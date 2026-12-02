// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @dev Local stand-in for the PQC Verify precompile (0x…0a01). Hardhat's simulated chain
///      has no QoreChain precompiles, so the tests place this code at that address. It
///      answers true only for (pubkey, signature, message) triples the test registered
///      after checking them with a real ML-DSA-87 implementation (the noble post-quantum library).
///      The live testnet runs use the real precompile.
contract MockPqcVerify {
    mapping(bytes32 => bool) public valid;

    function setValid(bytes calldata pubkey, bytes calldata signature, bytes calldata message) external {
        valid[keccak256(abi.encode(pubkey, signature, message))] = true;
    }

    function pqcVerify(bytes calldata pubkey, bytes calldata signature, bytes calldata message)
        external
        view
        returns (bool)
    {
        return valid[keccak256(abi.encode(pubkey, signature, message))];
    }
}

/// @dev Local stand-in for the PQC Key Status precompile (0x…0a02).
contract MockPqcKeyStatus {
    struct Key {
        bool registered;
        uint8 algorithmId;
        bytes pubkey;
        bool possessionProven;
    }

    mapping(address => Key) internal keys;

    function setKey(address account, bool registered, uint8 algorithmId, bytes calldata pubkey, bool proven) external {
        keys[account] = Key(registered, algorithmId, pubkey, proven);
    }

    function pqcKeyStatus(address account) external view returns (bool, uint8, bytes memory, bool) {
        Key storage k = keys[account];
        return (k.registered, k.algorithmId, k.pubkey, k.possessionProven);
    }
}

/// @dev A misbehaving verify precompile: answers with something other than one bool.
contract MockPqcVerifyWeird {
    uint256 public mode; // 0: two words, 1: the number 2

    function setMode(uint256 m) external {
        mode = m;
    }

    fallback(bytes calldata) external returns (bytes memory) {
        if (mode == 0) return abi.encode(uint256(1), uint256(1));
        return abi.encode(uint256(2));
    }
}

/// @dev A recipient that refuses payment, to test failed transfers.
contract RejectEther {
    receive() external payable {
        revert("no");
    }
}
