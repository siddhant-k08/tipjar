import test from "node:test";
import assert from "node:assert/strict";
import { loadConfig } from "../src/config.mjs";
import { maskSecret, redact, registerSecret } from "../src/utils/redact.mjs";

const BASE_ENV = {
  ONECLAW_API_KEY: "ocv_test_key_1234567890",
  ONECLAW_AGENT_ID: "11111111-1111-4111-8111-111111111111",
  VAULT_ID: "22222222-2222-4222-8222-222222222222",
};

test("loadConfig fails fast on missing vars and handles ENABLE_TX trimming/lowercasing", () => {
  assert.throws(() => loadConfig({}), /ONECLAW_API_KEY.*ONECLAW_AGENT_ID.*VAULT_ID/);

  const dry = loadConfig({ ...BASE_ENV });
  assert.equal(dry.enableTx, false);

  const live = loadConfig({ ...BASE_ENV, ENABLE_TX: "  TrUe  " });
  assert.equal(live.enableTx, true);

  const nonTrue = loadConfig({ ...BASE_ENV, ENABLE_TX: "yes" });
  assert.equal(nonTrue.enableTx, false);
});

test("maskSecret and redact hide sensitive values", () => {
  assert.equal(maskSecret("ocv_secret_987654"), "ocv_****7654");
  assert.equal(maskSecret("short"), "****");

  registerSecret("discord_bot_token_super_secret");
  const cleaned = redact(
    "Error with token discord_bot_token_super_secret and key ocv_abcdef123456 and eyJhbGciOiJFZERTQSJ9.abc.xyz"
  );
  assert.equal(cleaned.includes("discord_bot_token_super_secret"), false);
  assert.equal(cleaned.includes("ocv_abcdef123456"), false);
  assert.equal(cleaned.includes("eyJhbGciOiJFZERTQSJ9"), false);
});
