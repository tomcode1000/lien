// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @dev QoreChain PQC Verify precompile (0x…0a01, active on the diana testnet).
interface IQorePQCVerify {
    function pqcVerify(bytes calldata pubkey, bytes calldata signature, bytes calldata message)
        external
        view
        returns (bool valid);
}

/// @title FramedMarket
/// @notice A marketplace for things that live off chain (tickets, phones, land papers).
///         A seller posts a bond. Every sale is the seller's ML-DSA-87 signature naming
///         one buyer. Signing the same item to two different buyers is a double sale:
///         the two signatures are the proof, and the bond goes to the buyers.
///
///         Why post-quantum matters here: if the proof were two ECDSA signatures, an
///         attacker who recovers the seller's ECDSA key (a quantum computer can, from
///         the public key) could forge a double sale and take an honest seller's bond.
///         Here every proof, and every way money leaves a seller, needs the ML-DSA-87
///         key the seller had registered on chain when the bond was posted.
contract FramedMarket {
    address internal constant PQC_VERIFY = 0x0000000000000000000000000000000000000a01;
    address internal constant PQC_KEY_STATUS = 0x0000000000000000000000000000000000000a02;
    address internal constant BURN = 0x000000000000000000000000000000000000dEaD;

    uint8 internal constant ALG_ML_DSA_87 = 1;
    uint256 internal constant ML_DSA_87_PUBKEY_LEN = 2592;

    /// @notice Share of a forfeited bond that is burned, in basis points. The burn makes
    ///         reporting your own double sale (to a buyer you control) a loss.
    uint256 public constant BURN_BPS = 2000;

    uint256 public immutable minBond;
    uint64 public immutable exitDelay;
    /// @notice How long a sale's payment is held before anyone can release it to the seller
    ///         if the buyer has not confirmed delivery.
    uint64 public immutable settleDelay;

    struct Stall {
        bytes32 pqcKeyHash; // keccak256 of the ML-DSA-87 key registered when the bond was posted
        uint256 bond;
        uint64 exitAt; // 0 = no exit requested
        address exitTo;
        uint64 nonce; // for signed exits and payouts
        bool forfeited;
    }

    struct Sale {
        bytes32 itemId;
        address buyer;
        uint256 price;
        bytes signature; // seller's ML-DSA-87 signature over saleMessage(...)
    }

    struct Listing {
        uint256 price;
        string uri;
        address soldTo;
        uint64 soldAt;
        bool settled; // payment released to the seller, or refunded to the buyer
    }

    mapping(address => Stall) public stalls;
    mapping(address => mapping(bytes32 => Listing)) public listings;
    /// @notice Payments held for a seller's sales that are not settled yet. It can never
    ///         exceed the seller's bond, so the most a cheat can collect is less than the
    ///         bond they lose: selling the same thing twice never pays.
    mapping(address => uint256) public exposure;
    /// @notice Money anyone can withdraw: seller earnings, refunds and bond shares.
    mapping(address => uint256) public credit;
    /// @notice Earnings of a seller, paid out only with the seller's ML-DSA-87 signature.
    mapping(address => uint256) public earnings;

    bool private locked;

    event StallOpened(address indexed seller, bytes32 pqcKeyHash, uint256 bond);
    event BondToppedUp(address indexed seller, uint256 amount, uint256 bond);
    event Listed(address indexed seller, bytes32 indexed itemId, uint256 price, string uri);
    event Sold(address indexed seller, bytes32 indexed itemId, address indexed buyer, uint256 price);
    event DoubleSaleProven(
        address indexed seller,
        bytes32 indexed itemId,
        address buyerA,
        address buyerB,
        uint256 bond,
        uint256 burned
    );
    event Settled(address indexed seller, bytes32 indexed itemId, address indexed buyer, uint256 price);
    event Reclaimed(address indexed seller, bytes32 indexed itemId, address indexed buyer, uint256 price);
    event ExitRequested(address indexed seller, address to, uint64 exitAt);
    event ExitFinalized(address indexed seller, address to, uint256 amount);
    event EarningsPaid(address indexed seller, address to, uint256 amount);
    event Withdrawn(address indexed account, uint256 amount);

    error PrecompileInactive();
    error NoProvenPqcKey();
    error StallExists();
    error NoStall();
    error StallClosed();
    error BondTooSmall();
    error WrongKey();
    error BadSignature();
    error NotADoubleSale();
    error NotABuyer();
    error ItemNotListed();
    error AlreadySold();
    error WrongPrice();
    error ExitPending();
    error ExitNotReady();
    error OverExposed();
    error NotSold();
    error AlreadySettled();
    error NotYet();
    error SalesOpen();
    error StallNotForfeited();
    error NothingToPay();
    error TransferFailed();
    error Reentrancy();

    modifier nonReentrant() {
        if (locked) revert Reentrancy();
        locked = true;
        _;
        locked = false;
    }

    constructor(uint256 minBond_, uint64 exitDelay_, uint64 settleDelay_) {
        minBond = minBond_;
        exitDelay = exitDelay_;
        settleDelay = settleDelay_;
    }

    // ---------------------------------------------------------------------------------
    // Messages (domain-separated: chain id + this contract + an action tag)
    // ---------------------------------------------------------------------------------

    function saleMessage(address seller, bytes32 itemId, address buyer, uint256 price)
        public
        view
        returns (bytes memory)
    {
        return abi.encodePacked("FRAMED/v1/sale", block.chainid, address(this), seller, itemId, buyer, price);
    }

    function exitMessage(address seller, address to, uint64 nonce) public view returns (bytes memory) {
        return abi.encodePacked("FRAMED/v1/exit", block.chainid, address(this), seller, to, nonce);
    }

    function payoutMessage(address seller, address to, uint256 amount, uint64 nonce)
        public
        view
        returns (bytes memory)
    {
        return abi.encodePacked("FRAMED/v1/payout", block.chainid, address(this), seller, to, amount, nonce);
    }

    // ---------------------------------------------------------------------------------
    // Seller
    // ---------------------------------------------------------------------------------

    /// @notice Post a bond. The seller's ML-DSA-87 key is read from the chain (never from
    ///         the caller) and must have been registered with a proof of possession.
    function openStall() external payable {
        Stall storage s = stalls[msg.sender];
        if (s.pqcKeyHash != bytes32(0)) revert StallExists();
        if (msg.value < minBond) revert BondTooSmall();
        bytes memory pubkey = _provenKey(msg.sender);
        s.pqcKeyHash = keccak256(pubkey);
        s.bond = msg.value;
        emit StallOpened(msg.sender, s.pqcKeyHash, msg.value);
    }

    function topUp() external payable {
        Stall storage s = _openStall(msg.sender);
        if (s.exitAt != 0) revert ExitPending();
        s.bond += msg.value;
        emit BondToppedUp(msg.sender, msg.value, s.bond);
    }

    /// @notice List an item. Harmless on its own: a listing moves no money.
    function list(bytes32 itemId, uint256 price, string calldata uri) external {
        Stall storage s = _openStall(msg.sender);
        if (s.exitAt != 0) revert ExitPending();
        Listing storage l = listings[msg.sender][itemId];
        if (l.soldTo != address(0)) revert AlreadySold();
        l.price = price;
        l.uri = uri;
        emit Listed(msg.sender, itemId, price, uri);
    }

    /// @notice Start leaving. Needs the seller's ML-DSA-87 signature naming where the bond
    ///         goes. Double sales can still be proven until the delay ends.
    function requestExit(address to, bytes calldata pubkey, bytes calldata signature) external {
        Stall storage s = _openStall(msg.sender);
        if (s.exitAt != 0) revert ExitPending();
        _checkKey(s, pubkey);
        _verify(pubkey, signature, exitMessage(msg.sender, to, s.nonce));
        s.nonce++;
        s.exitTo = to;
        s.exitAt = uint64(block.timestamp) + exitDelay;
        emit ExitRequested(msg.sender, to, s.exitAt);
    }

    /// @notice Anyone can finish an exit once the delay has passed.
    function finalizeExit(address seller) external nonReentrant {
        Stall storage s = stalls[seller];
        if (s.exitAt == 0 || s.forfeited) revert NoStall();
        if (block.timestamp < s.exitAt) revert ExitNotReady();
        if (exposure[seller] != 0) revert SalesOpen(); // the bond backs every unsettled sale
        uint256 amount = s.bond;
        address to = s.exitTo;
        s.bond = 0;
        s.exitAt = 0;
        s.forfeited = true; // closed for good; open a new stall to sell again
        emit ExitFinalized(seller, to, amount);
        _send(to, amount);
    }

    /// @notice Pay out sale earnings, with the seller's ML-DSA-87 signature naming the
    ///         recipient and amount. A stolen classical key cannot redirect them.
    function payEarnings(address seller, address to, uint256 amount, bytes calldata pubkey, bytes calldata signature)
        external
        nonReentrant
    {
        Stall storage s = stalls[seller];
        if (s.pqcKeyHash == bytes32(0)) revert NoStall();
        if (amount == 0 || amount > earnings[seller]) revert NothingToPay();
        _checkKey(s, pubkey);
        _verify(pubkey, signature, payoutMessage(seller, to, amount, s.nonce));
        s.nonce++;
        earnings[seller] -= amount;
        emit EarningsPaid(seller, to, amount);
        _send(to, amount);
    }

    // ---------------------------------------------------------------------------------
    // Buyer
    // ---------------------------------------------------------------------------------

    /// @notice Buy a listed item with the seller's signed sale naming you. If the item was
    ///         already sold to someone else with a valid sale, this is a proven double
    ///         sale: you are refunded and the bond is split between both buyers.
    function buy(address seller, Sale calldata sale, bytes calldata pubkey) external payable nonReentrant {
        Stall storage s = _openStall(seller);
        if (sale.buyer != msg.sender) revert NotABuyer();
        Listing storage l = listings[seller][sale.itemId];
        if (l.price == 0) revert ItemNotListed();
        if (msg.value != sale.price || sale.price != l.price) revert WrongPrice();
        _checkKey(s, pubkey);
        _verify(pubkey, sale.signature, saleMessage(seller, sale.itemId, sale.buyer, sale.price));

        if (l.soldTo == address(0)) {
            if (s.exitAt != 0) revert ExitPending();
            if (exposure[seller] + msg.value > s.bond) revert OverExposed();
            exposure[seller] += msg.value; // held until delivery is confirmed
            l.soldTo = msg.sender;
            l.soldAt = uint64(block.timestamp);
            emit Sold(seller, sale.itemId, msg.sender, msg.value);
            return;
        }
        if (l.soldTo == msg.sender) revert AlreadySold();

        // A second valid sale of the same item to a different buyer: the first sale is on
        // record with its own verified signature, this one was just verified.
        credit[msg.sender] += msg.value; // refund
        _forfeit(seller, s, sale.itemId, l.soldTo, msg.sender);
    }

    /// @notice The buyer confirms delivery: the held payment becomes the seller's earnings.
    function confirmReceived(address seller, bytes32 itemId) external {
        Listing storage l = listings[seller][itemId];
        if (l.soldTo != msg.sender) revert NotABuyer();
        _settle(seller, itemId, l);
    }

    /// @notice If the buyer stays silent, anyone can release the payment after settleDelay,
    ///         unless the seller has been proven to double-sell in the meantime.
    function settle(address seller, bytes32 itemId) external {
        Listing storage l = listings[seller][itemId];
        if (l.soldTo == address(0)) revert NotSold();
        if (block.timestamp < l.soldAt + settleDelay) revert NotYet();
        _settle(seller, itemId, l); // refuses once the seller is a proven cheat: buyers reclaim instead
    }

    /// @notice After a seller is proven to double-sell, every buyer whose payment is still
    ///         held gets it back in full (on top of their share of the bond, if any).
    function reclaim(address seller, bytes32 itemId) external {
        if (!_provenCheat[seller]) revert StallNotForfeited();
        Listing storage l = listings[seller][itemId];
        if (l.soldTo != msg.sender) revert NotABuyer();
        if (l.settled) revert AlreadySettled();
        l.settled = true;
        exposure[seller] -= l.price;
        credit[msg.sender] += l.price;
        emit Reclaimed(seller, itemId, msg.sender, l.price);
    }

    /// @notice Prove a double sale made off chain (for example paid in cash): two valid
    ///         ML-DSA-87 sales of the same item to two different buyers. Only one of those
    ///         buyers can submit it, so nobody can copy the proof from the mempool.
    function proveDoubleSale(address seller, Sale calldata a, Sale calldata b, bytes calldata pubkey)
        external
        nonReentrant
    {
        Stall storage s = _openStall(seller);
        if (a.itemId != b.itemId || a.buyer == b.buyer) revert NotADoubleSale();
        if (msg.sender != a.buyer && msg.sender != b.buyer) revert NotABuyer();
        _checkKey(s, pubkey);
        _verify(pubkey, a.signature, saleMessage(seller, a.itemId, a.buyer, a.price));
        _verify(pubkey, b.signature, saleMessage(seller, b.itemId, b.buyer, b.price));
        _forfeit(seller, s, a.itemId, a.buyer, b.buyer);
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

    mapping(address => bool) internal _provenCheat;

    function _settle(address seller, bytes32 itemId, Listing storage l) internal {
        if (l.settled) revert AlreadySettled();
        if (_provenCheat[seller]) revert StallClosed();
        l.settled = true;
        exposure[seller] -= l.price;
        earnings[seller] += l.price;
        emit Settled(seller, itemId, l.soldTo, l.price);
    }

    function _forfeit(address seller, Stall storage s, bytes32 itemId, address buyerA, address buyerB) internal {
        _provenCheat[seller] = true;
        uint256 bond = s.bond;
        uint256 burned = (bond * BURN_BPS) / 10_000;
        uint256 each = (bond - burned) / 2;
        s.bond = 0;
        s.forfeited = true;
        s.exitAt = 0;
        credit[buyerA] += each;
        credit[buyerB] += bond - burned - each;
        emit DoubleSaleProven(seller, itemId, buyerA, buyerB, bond, burned);
        if (burned > 0) _send(BURN, burned);
    }

    function _openStall(address seller) internal view returns (Stall storage s) {
        s = stalls[seller];
        if (s.pqcKeyHash == bytes32(0)) revert NoStall();
        if (s.forfeited) revert StallClosed();
    }

    function _checkKey(Stall storage s, bytes calldata pubkey) internal view {
        if (keccak256(pubkey) != s.pqcKeyHash) revert WrongKey();
    }

    function _verify(bytes calldata pubkey, bytes calldata signature, bytes memory message) internal view {
        (bool ok, bytes memory ret) =
            PQC_VERIFY.staticcall(abi.encodeCall(IQorePQCVerify.pqcVerify, (pubkey, signature, message)));
        // An inactive precompile answers success with empty data: treat it as a failure.
        if (!ok || ret.length < 32) revert PrecompileInactive();
        if (!abi.decode(ret, (bool))) revert BadSignature();
    }

    function _provenKey(address account) internal view returns (bytes memory pubkey) {
        (bool ok, bytes memory ret) =
            PQC_KEY_STATUS.staticcall(abi.encodeWithSignature("pqcKeyStatus(address)", account));
        if (!ok || ret.length < 128) revert PrecompileInactive();
        bool registered;
        uint8 algorithmId;
        bool possessionProven;
        (registered, algorithmId, pubkey, possessionProven) = abi.decode(ret, (bool, uint8, bytes, bool));
        if (!registered || !possessionProven || algorithmId != ALG_ML_DSA_87 || pubkey.length != ML_DSA_87_PUBKEY_LEN)
        {
            revert NoProvenPqcKey();
        }
    }

    function _send(address to, uint256 amount) internal {
        (bool ok,) = payable(to).call{value: amount}("");
        if (!ok) revert TransferFailed();
    }
}
