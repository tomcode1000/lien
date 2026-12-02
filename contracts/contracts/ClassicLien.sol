// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {LienText} from "./LienText.sol";

/// @title ClassicLien
/// @notice The control group. The same deposit and the same double-pledge rule as
///         LienRegistry, but pledges are ECDSA (secp256k1) personal_sign signatures, as on
///         any EVM chain today. Whoever recovers a supplier's ECDSA private key (a quantum
///         computer can, from the public key every sender exposes) can forge a double pledge
///         and take an honest supplier's deposit. Testnet demo only: do not use.
contract ClassicLien {
    address internal constant BURN = 0x000000000000000000000000000000000000dEaD;
    uint256 public constant BURN_BPS = 2000;
    uint256 internal constant HALF_N = 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0;

    uint256 public immutable minDeposit;

    struct Pledge {
        address lender;
        uint256 advance;
        bytes signature; // 65-byte ECDSA personal_sign over pledgeText(...)
    }

    mapping(address => uint256) public deposit;
    mapping(address => bool) public closed;
    mapping(address => uint256) public credit;

    event DepositPosted(address indexed supplier, uint256 deposit);
    event DoublePledgeProven(bytes32 indexed invoiceId, address indexed supplier, address firstLender, address secondLender, uint256 deposit);
    event Withdrawn(address indexed account, uint256 amount);

    error DepositTooSmall();
    error NoAccount();
    error BadSignature();
    error NotADoublePledge();
    error NotTheLender();
    error NothingToPay();
    error TransferFailed();

    constructor(uint256 minDeposit_) {
        minDeposit = minDeposit_;
    }

    function pledgeText(address supplier, bytes32 invoiceId, address lender, uint256 advance) public view returns (string memory) {
        return string.concat(
            "Lien v1 (classic): I pledge this invoice\ninvoice id: ", _hex32(invoiceId),
            "\nsupplier: ", LienText.hex20(supplier),
            "\nlender: ", LienText.hex20(lender),
            "\nadvance (wei): ", LienText.dec(advance),
            "\nregistry: ", LienText.hex20(address(this))
        );
    }

    function postDeposit() external payable {
        if (msg.value < minDeposit) revert DepositTooSmall();
        if (closed[msg.sender]) revert NoAccount();
        deposit[msg.sender] += msg.value;
        emit DepositPosted(msg.sender, deposit[msg.sender]);
    }

    function proveDoublePledge(address supplier, bytes32 invoiceId, Pledge calldata a, Pledge calldata b) external {
        if (deposit[supplier] == 0) revert NoAccount();
        if (a.lender == b.lender) revert NotADoublePledge();
        if (msg.sender != a.lender && msg.sender != b.lender) revert NotTheLender();
        if (_signer(pledgeText(supplier, invoiceId, a.lender, a.advance), a.signature) != supplier) revert BadSignature();
        if (_signer(pledgeText(supplier, invoiceId, b.lender, b.advance), b.signature) != supplier) revert BadSignature();
        uint256 amount = deposit[supplier];
        uint256 burned = (amount * BURN_BPS) / 10_000;
        uint256 each = (amount - burned) / 2;
        deposit[supplier] = 0;
        closed[supplier] = true;
        credit[a.lender] += each;
        credit[b.lender] += amount - burned - each;
        emit DoublePledgeProven(invoiceId, supplier, a.lender, b.lender, amount);
        _send(BURN, burned);
    }

    function withdraw() external {
        uint256 amount = credit[msg.sender];
        if (amount == 0) revert NothingToPay();
        credit[msg.sender] = 0;
        emit Withdrawn(msg.sender, amount);
        _send(msg.sender, amount);
    }

    function _signer(string memory text, bytes calldata sig) internal pure returns (address) {
        if (sig.length != 65) revert BadSignature();
        bytes memory m = bytes(text);
        bytes32 digest = keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n", LienText.dec(m.length), m));
        bytes32 r = bytes32(sig[0:32]);
        bytes32 s = bytes32(sig[32:64]);
        if (uint256(s) > HALF_N) revert BadSignature();
        address signer = ecrecover(digest, uint8(sig[64]), r, s);
        if (signer == address(0)) revert BadSignature();
        return signer;
    }

    function _hex32(bytes32 v) internal pure returns (string memory) {
        bytes16 h = "0123456789abcdef";
        bytes memory out = new bytes(66);
        out[0] = "0";
        out[1] = "x";
        for (uint256 i = 0; i < 32; i++) {
            out[2 + i * 2] = h[uint8(v[i]) >> 4];
            out[3 + i * 2] = h[uint8(v[i]) & 0xf];
        }
        return string(out);
    }

    function _send(address to, uint256 amount) internal {
        (bool ok,) = payable(to).call{value: amount}("");
        if (!ok) revert TransferFailed();
    }
}
