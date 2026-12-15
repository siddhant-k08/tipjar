import { keccak256Hex } from "./keccak256.mjs";

const EVM_ADDRESS_REGEX = /^0x[0-9a-fA-F]{40}$/;

/**
 * Converts a 20-byte hex EVM address to its EIP-55 checksummed representation.
 * @param {string} address
 * @returns {string}
 */
export function toChecksumAddress(address) {
  if (typeof address !== "string" || !EVM_ADDRESS_REGEX.test(address)) {
    throw new Error("Invalid EVM address format. Expected 0x followed by 40 hex characters.");
  }
  const lower = address.slice(2).toLowerCase();
  const hash = keccak256Hex(lower);
  let out = "0x";
  for (let i = 0; i < 40; i++) {
    const ch = lower[i];
    out += Number.parseInt(hash[i], 16) >= 8 ? ch.toUpperCase() : ch;
  }
  return out;
}

/**
 * Strictly validates an EVM address against EIP-55 mixed-case checksum rules.
 * @param {string} address
 * @returns {{ valid: true, checksummed: string } | { valid: false, reason: string, expected?: string }}
 */
export function validateChecksumAddress(address) {
  if (typeof address !== "string" || !EVM_ADDRESS_REGEX.test(address.trim())) {
    return {
      valid: false,
      reason: "Invalid Ethereum address format. Expected 0x followed by 40 hexadecimal characters.",
    };
  }
  const trimmed = address.trim();
  const expected = toChecksumAddress(trimmed);
  if (trimmed !== expected) {
    return {
      valid: false,
      reason: `EIP-55 checksum mismatch. Please provide the properly checksummed address (${expected}).`,
      expected,
    };
  }
  return { valid: true, checksummed: expected };
}
