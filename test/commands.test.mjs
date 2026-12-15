import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { loadConfig } from "../src/config.mjs";
import { AddressStore } from "../src/services/store.mjs";
import { createCommandHandler, validateEthAmount } from "../src/bot/commands.mjs";

const BASE_ENV = {
  ONECLAW_API_KEY: "ocv_test_key_1234567890",
  ONECLAW_AGENT_ID: "11111111-1111-4111-8111-111111111111",
  VAULT_ID: "22222222-2222-4222-8222-222222222222",
};

function createMockInteraction(
  commandName,
  options = {},
  user = { id: "sender-1", username: "sender", bot: false }
) {
  const replies = [];
  let deferred = false;
  let replied = false;
  return {
    commandName,
    user,
    get deferred() {
      return deferred;
    },
    get replied() {
      return replied;
    },
    isChatInputCommand: () => true,
    options: {
      getString: (name) => options[name],
      getUser: (name) => options[name],
    },
    async reply(payload) {
      replied = true;
      replies.push({ type: "reply", payload });
    },
    async deferReply() {
      deferred = true;
    },
    async editReply(payload) {
      replied = true;
      replies.push({ type: "editReply", payload });
    },
    replies,
  };
}

test("validateEthAmount accepts valid decimals and rejects invalid amounts", () => {
  assert.deepEqual(validateEthAmount("0.0005"), { valid: true, value: "0.0005" });
  assert.deepEqual(validateEthAmount("00.001"), { valid: true, value: "0.001" });
  assert.equal(validateEthAmount("0").valid, false);
  assert.equal(validateEthAmount("0.000").valid, false);
  assert.equal(validateEthAmount("-0.001").valid, false);
  assert.equal(validateEthAmount("abc").valid, false);
});

test("AddressStore saves and reloads registrations", async () => {
  const dir = await mkdtemp(join(tmpdir(), "tipjar-store-"));
  try {
    const file = join(dir, "registrations.json");
    const store1 = new AddressStore(file);
    await store1.load();
    await store1.set("user-1", "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed", "alice");

    const store2 = new AddressStore(file);
    await store2.load();
    const record = store2.get("user-1");
    assert.equal(record.address, "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed");
    assert.equal(record.username, "alice");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("Slash commands handle /register, /limits, /tip dry-run, cooldown, live success and 403", async () => {
  const dir = await mkdtemp(join(tmpdir(), "tipjar-cmd-"));
  try {
    const store = new AddressStore(join(dir, "registrations.json"));
    await store.load();

    let nowMs = 100_000;
    const config = loadConfig({ ...BASE_ENV, ENABLE_TX: "false", TIP_COOLDOWN_SECONDS: "60" });

    const mockOneClaw = {
      buildSepoliaIntentPayload: (to, value) => ({ chain: "sepolia", to, value, data: "0x" }),
      submitSepoliaTip: async (_to, value) => {
        if (value === "0.002") {
          return { ok: false, status: 403, reason: "Transaction value exceeds tx_max_value (0.001)" };
        }
        return {
          ok: true,
          status: 201,
          tx: { id: "tx-1", tx_hash: "0xabc123", chain: "sepolia", status: "broadcast" },
        };
      },
    };

    const handler = createCommandHandler({
      config,
      store,
      oneclaw: mockOneClaw,
      nowFn: () => nowMs,
    });

    const recipient = { id: "recip-1", username: "alice", bot: false };
    const validAddr = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";

    const regIx = createMockInteraction("register", { address: validAddr }, recipient);
    await handler(regIx);
    assert.equal(regIx.replies[0].payload.embeds[0].data.title, "Sepolia Address Registered");

    const limIx = createMockInteraction("limits");
    await handler(limIx);
    assert.equal(limIx.replies[0].payload.embeds[0].data.title, "1Claw Tipjar Guardrails");

    const dryIx = createMockInteraction("tip", { user: recipient, amount: "0.0005" });
    await handler(dryIx);
    assert.match(dryIx.replies[0].payload.embeds[0].data.title, /DRY RUN/);

    nowMs += 30_000;
    const coolIx = createMockInteraction("tip", { user: recipient, amount: "0.0005" });
    await handler(coolIx);
    assert.equal(coolIx.replies[0].payload.embeds[0].data.title, "Cooldown Active");

    config.enableTx = true;
    nowMs += 31_000;
    const liveOkIx = createMockInteraction("tip", { user: recipient, amount: "0.0005" });
    await handler(liveOkIx);
    const okEmbed = liveOkIx.replies[0].payload.embeds[0].data;
    assert.equal(okEmbed.color, 0x22c55e);
    assert.match(okEmbed.fields[3].value, /https:\/\/sepolia\.etherscan\.io\/tx\/0xabc123/);

    nowMs += 61_000;
    const live403Ix = createMockInteraction("tip", { user: recipient, amount: "0.002" });
    await handler(live403Ix);
    const errEmbed = live403Ix.replies[0].payload.embeds[0].data;
    assert.equal(errEmbed.color, 0xef4444);
    assert.equal(errEmbed.fields[0].value, "Transaction value exceeds tx_max_value (0.001)");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
