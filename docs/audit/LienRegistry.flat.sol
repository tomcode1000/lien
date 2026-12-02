// Sources flattened with hardhat v3.24.0 https://hardhat.org

// SPDX-License-Identifier: MIT

// File contracts/LienText.sol

// Original license: SPDX_License_Identifier: MIT
pragma solidity ^0.8.28;

/// @notice Small text helpers for the human-readable messages people sign.
library LienText {
    bytes16 private constant HEX = "0123456789abcdef";

    /// @notice Decimal string of an unsigned integer.
    function dec(uint256 v) internal pure returns (string memory) {
        if (v == 0) return "0";
        uint256 len;
        for (uint256 t = v; t != 0; t /= 10) len++;
        bytes memory out = new bytes(len);
        while (v != 0) {
            out[--len] = bytes1(uint8(48 + (v % 10)));
            v /= 10;
        }
        return string(out);
    }

    /// @notice Lower-case 0x-prefixed hex of an address.
    function hex20(address a) internal pure returns (string memory) {
        bytes memory out = new bytes(42);
        out[0] = "0";
        out[1] = "x";
        uint160 v = uint160(a);
        for (uint256 i = 41; i > 1; i--) {
            out[i] = HEX[v & 0xf];
            v >>= 4;
        }
        return string(out);
    }
}


// File contracts/LienRegistry.sol

// Original license: SPDX_License_Identifier: MIT
pragma solidity ^0.8.28;

/// @title LienRegistry
/// @notice An invoice can be financed once.
///
///         A supplier who needs cash pledges an invoice to a lender. The lender's advance
///         is accepted only if, in the same transaction:
///           1. the supplier signed the pledge with their ML-DSA-87 key,
///           2. the customer who owes the invoice confirmed it with their ML-DSA-87 key,
///           3. the invoice's fingerprint has never been financed before.
///         A second pledge of the same invoice is self-proving fraud: the second lender is
///         refunded at once and the supplier's deposit is split between the lenders.
///
///         Every signature is plain text the wallet shows (QoreX signArbitrary, QoreSign
///         message-signing v1) and is checked on chain with the pqcVerify precompile against
///         keys read from the chain. With ECDSA instead (see ClassicLien), whoever recovers a
///         supplier's key could forge two pledges and take an honest supplier's deposit, and
///         after Q-Day any ECDSA pledge could be denied as a possible forgery.
contract LienRegistry {
    address internal constant PQC_VERIFY = 0x0000000000000000000000000000000000000a01;
    address internal constant PQC_KEY_STATUS = 0x0000000000000000000000000000000000000a02;
    address internal constant BURN = 0x000000000000000000000000000000000000dEaD;
    uint8 internal constant ALG_ML_DSA_87 = 1;
    uint256 internal constant ML_DSA_87_PUBKEY_LEN = 2592;

    /// @notice Share of a forfeited deposit that is burned (basis points), so pledging an
    ///         invoice twice to a lender you control is always a loss.
    uint256 public constant BURN_BPS = 2000;

    uint256 public immutable minDeposit;
    uint64 public immutable exitDelay;
    /// @notice How long an advance is held before it can be released to the supplier, so a
    ///         lender holding an earlier signed pledge can still object.
    uint64 public immutable holdPeriod;
    /// @notice "qorechain-msg-v1|<chain id>|", the prefix QoreX puts before signed messages.
    bytes public msgPrefix;

    struct Supplier {
        bytes32 pqcKeyHash; // ML-DSA-87 key registered on chain when the deposit was posted
        uint256 deposit;
        uint64 exitAt;
        address exitTo;
        uint64 nonce;
        bool closed;
    }

    struct Invoice {
        address debtor; // the customer who owes the invoice
        string number;
        uint256 amount;
        uint64 dueDate;
    }

    struct Pledge {
        address lender;
        uint256 advance;
        bytes signature; // supplier's ML-DSA-87 signature over pledgeText(...)
    }

    struct Financing {
        address supplier;
        address lender;
        uint256 advance;
        uint64 fundedAt;
        bool settled; // released to the supplier, or reclaimed by the lender
    }

    mapping(address => Supplier) public suppliers;
    mapping(bytes32 => Financing) public financings;
    /// @notice Advances held for a supplier and not yet released.
    mapping(address => uint256) public held;
    mapping(address => bool) public provenDoublePledger;
    mapping(address => uint256) public earnings; // paid out only with the supplier's ML-DSA-87 signature
    mapping(address => uint256) public credit; // refunds and deposit shares, anyone withdraws their own

    bool private locked;

    event DepositPosted(address indexed supplier, bytes32 pqcKeyHash, uint256 deposit);
    event DepositToppedUp(address indexed supplier, uint256 amount, uint256 deposit);
    event Financed(bytes32 indexed invoiceId, address indexed supplier, address indexed lender, uint256 advance);
    event DoublePledgeProven(
        bytes32 indexed invoiceId, address indexed supplier, address firstLender, address secondLender, uint256 deposit, uint256 burned
    );
    event Released(bytes32 indexed invoiceId, address indexed supplier, uint256 advance);
    event Reclaimed(bytes32 indexed invoiceId, address indexed lender, uint256 advance);
    event ExitRequested(address indexed supplier, address to, uint64 exitAt);
    event ExitFinalized(address indexed supplier, address to, uint256 amount);
    event EarningsPaid(address indexed supplier, address to, uint256 amount);
    event Withdrawn(address indexed account, uint256 amount);

    error PrecompileInactive();
    error NoProvenPqcKey();
    error AccountExists();
    error NoAccount();
    error AccountClosed();
    error DepositTooSmall();
    error WrongKey();
    error BadSignature();
    error NotTheLender();
    error WrongAdvance();
    error InvoiceOverdue();
    error AlreadyFinanced();
    error NotADoublePledge();
    error NotFinanced();
    error AlreadySettled();
    error NotYet();
    error NotProvenCheat();
    error ExitPending();
    error ExitNotReady();
    error AdvancesHeld();
    error NothingToPay();
    error TransferFailed();
    error Reentrancy();

    modifier nonReentrant() {
        if (locked) revert Reentrancy();
        locked = true;
        _;
        locked = false;
    }

    constructor(uint256 minDeposit_, uint64 exitDelay_, uint64 holdPeriod_, string memory chainName) {
        minDeposit = minDeposit_;
        exitDelay = exitDelay_;
        holdPeriod = holdPeriod_;
        msgPrefix = abi.encodePacked("qorechain-msg-v1|", chainName, "|");
    }

    // ---------------------------------------------------------------------------------
    // What people sign: plain text, shown by the wallet, bound to this contract
    // ---------------------------------------------------------------------------------

    /// @notice The invoice's fingerprint. Lenders compute it from the invoice they are shown;
    ///         the chain stores only the hash.
    function invoiceIdOf(Invoice calldata inv) public pure returns (bytes32) {
        return keccak256(abi.encode("LIEN/v1/invoice", inv.debtor, inv.number, inv.amount, inv.dueDate));
    }

    function pledgeText(address supplier, Invoice calldata inv, address lender, uint256 advance)
        public
        view
        returns (string memory)
    {
        return string.concat(
            "Lien v1: I pledge this invoice\n",
            _invoiceLines(inv),
            "\nsupplier: ", LienText.hex20(supplier),
            "\nlender: ", LienText.hex20(lender),
            "\nadvance (wei): ", LienText.dec(advance),
            "\nregistry: ", LienText.hex20(address(this))
        );
    }

    function confirmText(address supplier, Invoice calldata inv) public view returns (string memory) {
        return string.concat(
            "Lien v1: I confirm I owe this invoice\n",
            _invoiceLines(inv),
            "\nsupplier: ", LienText.hex20(supplier),
            "\nregistry: ", LienText.hex20(address(this))
        );
    }

    function exitText(address supplier, address to, uint64 nonce) public view returns (string memory) {
        return string.concat(
            "Lien v1: close my supplier account\nsupplier: ", LienText.hex20(supplier),
            "\nsend deposit to: ", LienText.hex20(to),
            "\nnonce: ", LienText.dec(nonce),
            "\nregistry: ", LienText.hex20(address(this))
        );
    }

    function payoutText(address supplier, address to, uint256 amount, uint64 nonce) public view returns (string memory) {
        return string.concat(
            "Lien v1: pay out my earnings\nsupplier: ", LienText.hex20(supplier),
            "\nto: ", LienText.hex20(to),
            "\namount (wei): ", LienText.dec(amount),
            "\nnonce: ", LienText.dec(nonce),
            "\nregistry: ", LienText.hex20(address(this))
        );
    }

    /// @notice The exact bytes ML-DSA-87 signs: the QoreX message prefix, then the text.
    function signedBytes(string memory text) public view returns (bytes memory) {
        return abi.encodePacked(msgPrefix, text);
    }

    // ---------------------------------------------------------------------------------
    // Supplier
    // ---------------------------------------------------------------------------------

    /// @notice Post a deposit. The supplier's ML-DSA-87 key is read from the chain (never
    ///         from the caller) and must have been registered with a proof of possession.
    function postDeposit() external payable {
        Supplier storage s = suppliers[msg.sender];
        if (s.pqcKeyHash != bytes32(0)) revert AccountExists();
        if (msg.value < minDeposit) revert DepositTooSmall();
        s.pqcKeyHash = keccak256(_provenKey(msg.sender));
        s.deposit = msg.value;
        emit DepositPosted(msg.sender, s.pqcKeyHash, msg.value);
    }

    function topUp() external payable {
        Supplier storage s = _active(msg.sender);
        if (s.exitAt != 0) revert ExitPending();
        s.deposit += msg.value;
        emit DepositToppedUp(msg.sender, msg.value, s.deposit);
    }

    function requestExit(address to, bytes calldata pubkey, bytes calldata signature) external {
        Supplier storage s = _active(msg.sender);
        if (s.exitAt != 0) revert ExitPending();
        _checkKey(s, pubkey);
        _verify(pubkey, signature, exitText(msg.sender, to, s.nonce));
        s.nonce++;
        s.exitTo = to;
        s.exitAt = uint64(block.timestamp) + exitDelay;
        emit ExitRequested(msg.sender, to, s.exitAt);
    }

    function finalizeExit(address supplier) external nonReentrant {
        Supplier storage s = suppliers[supplier];
        if (s.exitAt == 0 || s.closed) revert NoAccount();
        if (block.timestamp < s.exitAt) revert ExitNotReady();
        if (held[supplier] != 0) revert AdvancesHeld();
        uint256 amount = s.deposit;
        address to = s.exitTo;
        s.deposit = 0;
        s.exitAt = 0;
        s.closed = true;
        emit ExitFinalized(supplier, to, amount);
        _send(to, amount);
    }

    function payEarnings(address supplier, address to, uint256 amount, bytes calldata pubkey, bytes calldata signature)
        external
        nonReentrant
    {
        Supplier storage s = suppliers[supplier];
        if (s.pqcKeyHash == bytes32(0)) revert NoAccount();
        if (amount == 0 || amount > earnings[supplier]) revert NothingToPay();
        _checkKey(s, pubkey);
        _verify(pubkey, signature, payoutText(supplier, to, amount, s.nonce));
        s.nonce++;
        earnings[supplier] -= amount;
        emit EarningsPaid(supplier, to, amount);
        _send(to, amount);
    }

    // ---------------------------------------------------------------------------------
    // Lender
    // ---------------------------------------------------------------------------------

    /// @notice Fund an invoice. Accepted only with the supplier's signed pledge naming you,
    ///         the customer's signed confirmation, and an invoice never financed before.
    function fund(address supplier, Invoice calldata inv, Pledge calldata p, bytes calldata confirmSig, bytes calldata supplierKey)
        external
        payable
        nonReentrant
    {
        Supplier storage s = _active(supplier);
        if (p.lender != msg.sender) revert NotTheLender();
        if (msg.value != p.advance || p.advance == 0 || p.advance > inv.amount) revert WrongAdvance();
        if (inv.dueDate <= block.timestamp) revert InvoiceOverdue();

        _checkKey(s, supplierKey);
        _verify(supplierKey, p.signature, pledgeText(supplier, inv, p.lender, p.advance));
        // The customer's key comes from the chain, so a fake customer needs a real account
        // with a proven key, and the confirmation names this supplier and this invoice.
        _verify(_provenKey(inv.debtor), confirmSig, confirmText(supplier, inv));

        bytes32 id = invoiceIdOf(inv);
        Financing storage f = financings[id];
        if (f.lender == address(0)) {
            if (s.exitAt != 0) revert ExitPending();
            financings[id] = Financing(supplier, msg.sender, msg.value, uint64(block.timestamp), false);
            held[supplier] += msg.value;
            emit Financed(id, supplier, msg.sender, msg.value);
            return;
        }
        if (f.lender == msg.sender || f.supplier != supplier) revert AlreadyFinanced();
        // The same supplier pledged the same invoice to a second lender: both pledges are
        // verified signatures. Refund the second lender and forfeit the deposit.
        credit[msg.sender] += msg.value;
        _forfeit(id, supplier, s, f.lender, msg.sender);
    }

    /// @notice Prove a double pledge made off chain: two valid pledges of one invoice to two
    ///         different lenders. Only one of those lenders can submit it.
    function proveDoublePledge(address supplier, Invoice calldata inv, Pledge calldata a, Pledge calldata b, bytes calldata supplierKey)
        external
        nonReentrant
    {
        Supplier storage s = _active(supplier);
        if (a.lender == b.lender) revert NotADoublePledge();
        if (msg.sender != a.lender && msg.sender != b.lender) revert NotTheLender();
        _checkKey(s, supplierKey);
        _verify(supplierKey, a.signature, pledgeText(supplier, inv, a.lender, a.advance));
        _verify(supplierKey, b.signature, pledgeText(supplier, inv, b.lender, b.advance));
        _forfeit(invoiceIdOf(inv), supplier, s, a.lender, b.lender);
    }

    /// @notice The lender releases the advance to the supplier before the hold ends.
    function release(bytes32 invoiceId) external {
        Financing storage f = financings[invoiceId];
        if (f.lender != msg.sender) revert NotTheLender();
        _release(invoiceId, f);
    }

    /// @notice Anyone releases a held advance once the hold period has passed.
    function settle(bytes32 invoiceId) external {
        Financing storage f = financings[invoiceId];
        if (f.lender == address(0)) revert NotFinanced();
        if (block.timestamp < f.fundedAt + holdPeriod) revert NotYet();
        _release(invoiceId, f);
    }

    /// @notice After a supplier is proven to double-pledge, every lender whose advance is
    ///         still held gets it back in full.
    function reclaim(bytes32 invoiceId) external {
        Financing storage f = financings[invoiceId];
        if (f.lender != msg.sender) revert NotTheLender();
        if (!provenDoublePledger[f.supplier]) revert NotProvenCheat();
        if (f.settled) revert AlreadySettled();
        f.settled = true;
        held[f.supplier] -= f.advance;
        credit[msg.sender] += f.advance;
        emit Reclaimed(invoiceId, msg.sender, f.advance);
    }

    function withdraw() external nonReentrant {
        uint256 amount = credit[msg.sender];
        if (amount == 0) revert NothingToPay();
        credit[msg.sender] = 0;
        emit Withdrawn(msg.sender, amount);
        _send(msg.sender, amount);
    }

    // ---------------------------------------------------------------------------------
    // Internal
    // ---------------------------------------------------------------------------------

    function _invoiceLines(Invoice calldata inv) internal pure returns (string memory) {
        return string.concat(
            "invoice: ", inv.number,
            "\ncustomer: ", LienText.hex20(inv.debtor),
            "\namount (wei): ", LienText.dec(inv.amount),
            "\ndue (unix): ", LienText.dec(inv.dueDate)
        );
    }

    function _release(bytes32 invoiceId, Financing storage f) internal {
        if (f.settled) revert AlreadySettled();
        if (provenDoublePledger[f.supplier]) revert AccountClosed();
        f.settled = true;
        held[f.supplier] -= f.advance;
        earnings[f.supplier] += f.advance;
        emit Released(invoiceId, f.supplier, f.advance);
    }

    function _forfeit(bytes32 id, address supplier, Supplier storage s, address first, address second) internal {
        provenDoublePledger[supplier] = true;
        uint256 dep = s.deposit;
        uint256 burned = (dep * BURN_BPS) / 10_000;
        uint256 each = (dep - burned) / 2;
        s.deposit = 0;
        s.closed = true;
        s.exitAt = 0;
        credit[first] += each;
        credit[second] += dep - burned - each;
        emit DoublePledgeProven(id, supplier, first, second, dep, burned);
        if (burned > 0) _send(BURN, burned);
    }

    function _active(address supplier) internal view returns (Supplier storage s) {
        s = suppliers[supplier];
        if (s.pqcKeyHash == bytes32(0)) revert NoAccount();
        if (s.closed) revert AccountClosed();
    }

    function _checkKey(Supplier storage s, bytes calldata pubkey) internal view {
        if (keccak256(pubkey) != s.pqcKeyHash) revert WrongKey();
    }

    function _verify(bytes memory pubkey, bytes calldata signature, string memory text) internal view {
        (bool ok, bytes memory ret) = PQC_VERIFY.staticcall(
            abi.encodeWithSignature("pqcVerify(bytes,bytes,bytes)", pubkey, signature, signedBytes(text))
        );
        // An inactive precompile answers success with empty data, and anything other than one
        // ABI-encoded bool is unexpected: both are failures (QCAI Stage 1, finding 3).
        if (!ok || ret.length != 32) revert PrecompileInactive();
        uint256 word = abi.decode(ret, (uint256));
        if (word > 1) revert PrecompileInactive();
        if (word == 0) revert BadSignature();
    }

    function _provenKey(address account) internal view returns (bytes memory pubkey) {
        (bool ok, bytes memory ret) = PQC_KEY_STATUS.staticcall(abi.encodeWithSignature("pqcKeyStatus(address)", account));
        if (!ok || ret.length < 128) revert PrecompileInactive();
        bool registered;
        uint8 algorithmId;
        bool possessionProven;
        (registered, algorithmId, pubkey, possessionProven) = abi.decode(ret, (bool, uint8, bytes, bool));
        if (!registered || !possessionProven || algorithmId != ALG_ML_DSA_87 || pubkey.length != ML_DSA_87_PUBKEY_LEN) {
            revert NoProvenPqcKey();
        }
    }

    function _send(address to, uint256 amount) internal {
        (bool ok,) = payable(to).call{value: amount}("");
        if (!ok) revert TransferFailed();
    }
}

