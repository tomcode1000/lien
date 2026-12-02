// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @title ClassicMarket
/// @notice The control group. The same bond and the same double-sale rule as FramedMarket,
///         but the proof is two ECDSA (secp256k1) signatures, as it would be on any EVM
///         chain today. Whoever recovers the seller's ECDSA private key (a quantum computer
///         can, from the public key every sender exposes) can forge a "double sale" and
///         take an honest seller's bond. Testnet demo only: do not use.
contract ClassicMarket {
    address internal constant BURN = 0x000000000000000000000000000000000000dEaD;
    uint256 public constant BURN_BPS = 2000;

    uint256 public immutable minBond;

    struct Sale {
        bytes32 itemId;
        address buyer;
        uint256 price;
        bytes signature; // 65-byte ECDSA signature over the EIP-191 hash of saleMessage(...)
    }

    mapping(address => uint256) public bond;
    mapping(address => bool) public forfeited;
    mapping(address => uint256) public credit;

    event StallOpened(address indexed seller, uint256 bond);
    event DoubleSaleProven(address indexed seller, bytes32 indexed itemId, address buyerA, address buyerB, uint256 bond);
    event Withdrawn(address indexed account, uint256 amount);

    error BondTooSmall();
    error NoStall();
    error BadSignature();
    error NotADoubleSale();
    error NotABuyer();
    error NothingToPay();
    error TransferFailed();

    constructor(uint256 minBond_) {
        minBond = minBond_;
    }

    function saleMessage(address seller, bytes32 itemId, address buyer, uint256 price)
        public
        view
        returns (bytes memory)
    {
        return abi.encodePacked("CLASSIC/v1/sale", block.chainid, address(this), seller, itemId, buyer, price);
    }

    function openStall() external payable {
        if (msg.value < minBond) revert BondTooSmall();
        if (forfeited[msg.sender]) revert NoStall();
        bond[msg.sender] += msg.value;
        emit StallOpened(msg.sender, bond[msg.sender]);
    }

    function proveDoubleSale(address seller, Sale calldata a, Sale calldata b) external {
        if (bond[seller] == 0) revert NoStall();
        if (a.itemId != b.itemId || a.buyer == b.buyer) revert NotADoubleSale();
        if (msg.sender != a.buyer && msg.sender != b.buyer) revert NotABuyer();
        if (_signer(saleMessage(seller, a.itemId, a.buyer, a.price), a.signature) != seller) revert BadSignature();
        if (_signer(saleMessage(seller, b.itemId, b.buyer, b.price), b.signature) != seller) revert BadSignature();
        uint256 amount = bond[seller];
        uint256 burned = (amount * BURN_BPS) / 10_000;
        uint256 each = (amount - burned) / 2;
        bond[seller] = 0;
        forfeited[seller] = true;
        credit[a.buyer] += each;
        credit[b.buyer] += amount - burned - each;
        emit DoubleSaleProven(seller, a.itemId, a.buyer, b.buyer, amount);
        _send(BURN, burned);
    }

    function withdraw() external {
        uint256 amount = credit[msg.sender];
        if (amount == 0) revert NothingToPay();
        credit[msg.sender] = 0;
        emit Withdrawn(msg.sender, amount);
        _send(msg.sender, amount);
    }

    function _signer(bytes memory message, bytes calldata sig) internal pure returns (address) {
        if (sig.length != 65) revert BadSignature();
        bytes32 digest = keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n", _len(message.length), message));
        bytes32 r = bytes32(sig[0:32]);
        bytes32 s = bytes32(sig[32:64]);
        uint8 v = uint8(sig[64]);
        // Reject malleable high-s signatures.
        if (uint256(s) > 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0) revert BadSignature();
        address signer = ecrecover(digest, v, r, s);
        if (signer == address(0)) revert BadSignature();
        return signer;
    }

    function _len(uint256 n) internal pure returns (bytes memory) {
        // decimal string of n (message lengths here are under 1000)
        if (n == 0) return "0";
        bytes memory out;
        while (n > 0) {
            out = abi.encodePacked(bytes1(uint8(48 + (n % 10))), out);
            n /= 10;
        }
        return out;
    }

    function _send(address to, uint256 amount) internal {
        (bool ok,) = payable(to).call{value: amount}("");
        if (!ok) revert TransferFailed();
    }
}
