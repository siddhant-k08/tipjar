import test from "node:test";
import assert from "node:assert/strict";
import { toChecksumAddress, validateChecksumAddress } from "../src/crypto/eip55.mjs";

test("EIP-55 checksum validation accepts official vectors and rejects bad checksums", () => {
  const vectors = [
    "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed",
    "0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359",
    "0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB",
    "0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb",
  ];

  for (const addr of vectors) {
    assert.equal(toChecksumAddress(addr.toLowerCase()), addr);
    const res = validateChecksumAddress(addr);
    assert.equal(res.valid, true);
    assert.equal(res.checksummed, addr);
  }

  const lowercase = validateChecksumAddress(vectors[0].toLowerCase());
  assert.equal(lowercase.valid, false);
  assert.equal(lowercase.expected, vectors[0]);

  const badCase = validateChecksumAddress("0x5aaeb6053F3E94C9b9A09f33669435E7Ef1BeAed");
  assert.equal(badCase.valid, false);

  const badFormat = validateChecksumAddress("not-an-address");
  assert.equal(badFormat.valid, false);
});
