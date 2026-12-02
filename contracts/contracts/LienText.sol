// SPDX-License-Identifier: MIT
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
