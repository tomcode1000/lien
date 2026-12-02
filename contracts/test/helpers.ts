import { ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import { bytesToHex, hexToBytes, keccak256, toHex, type Hex } from "viem";

export const PQC_VERIFY = "0x0000000000000000000000000000000000000a01" as const;
export const PQC_KEY_STATUS = "0x0000000000000000000000000000000000000a02" as const;

export type PqKey = { publicKey: Hex; secretKey: Uint8Array };

/** Deterministic ML-DSA-87 key from a 32-byte seed byte, so runs are repeatable. */
export function pqKey(seedByte: number): PqKey {
  const seed = new Uint8Array(32).fill(seedByte);
  const kp = ml_dsa87.keygen(seed);
  return { publicKey: bytesToHex(kp.publicKey), secretKey: kp.secretKey };
}

/** A real ML-DSA-87 signature (FIPS 204, empty context), as the precompile expects. */
export function pqSign(key: PqKey, message: Hex): Hex {
  const msg = hexToBytes(message);
  return bytesToHex(ml_dsa87.sign(msg, key.secretKey));
}

export function pqCheck(publicKey: Hex, signature: Hex, message: Hex): boolean {
  try {
    return ml_dsa87.verify(hexToBytes(signature), hexToBytes(message), hexToBytes(publicKey));
  } catch {
    return false;
  }
}

/** ML-DSA-87 key from a unique 32-byte seed derived from a label (no collisions across labels). */
export function pqKeyFrom(label: string): PqKey {
  const seed = hexToBytes(keccak256(toHex(label)));
  const kp = ml_dsa87.keygen(seed);
  return { publicKey: bytesToHex(kp.publicKey), secretKey: kp.secretKey };
}
