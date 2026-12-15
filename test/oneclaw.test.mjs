import test from "node:test";
import assert from "node:assert/strict";
import { OneClawClient } from "../src/services/oneclaw.mjs";

const CLIENT_CONFIG = {
  baseUrl: "https://api.1claw.co",
  apiKey: "ocv_test_key_1234567890",
  agentId: "11111111-1111-4111-8111-111111111111",
  vaultId: "22222222-2222-4222-8222-222222222222",
};

test("OneClawClient caches JWT and secrets and counts requests accurately", async () => {
  const mockFetch = async (url, init) => {
    if (url.endsWith("/v1/auth/agent-token")) {
      return new Response(
        JSON.stringify({ access_token: "eyJmock.token.value", token_type: "Bearer", expires_in: 900 }),
        { status: 200 }
      );
    }
    if (url.includes("/secrets/api-keys/discord")) {
      return new Response(
        JSON.stringify({ path: "api-keys/discord", value: "discord_secret_token_value" }),
        { status: 200 }
      );
    }
    if (url.endsWith("/transactions")) {
      const body = JSON.parse(init.body);
      if (body.value === "0.01") {
        return new Response(
          JSON.stringify({
            type: "about:blank",
            title: "Forbidden",
            status: 403,
            detail: "Transaction value 0.01 exceeds tx_max_value limit of 0.001",
          }),
          { status: 403 }
        );
      }
      return new Response(
        JSON.stringify({ id: "tx-uuid-1", tx_hash: "0xdeadbeef", chain: "sepolia", status: "broadcast" }),
        { status: 201 }
      );
    }
    return new Response("not found", { status: 404 });
  };

  const client = new OneClawClient(CLIENT_CONFIG, mockFetch);

  assert.equal(await client.getSecret("api-keys/discord"), "discord_secret_token_value");
  assert.equal(await client.getSecret("api-keys/discord"), "discord_secret_token_value");

  const okTx = await client.submitSepoliaTip("0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed", "0.0005");
  assert.equal(okTx.ok, true);
  assert.equal(okTx.tx.tx_hash, "0xdeadbeef");

  const rejectedTx = await client.submitSepoliaTip("0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed", "0.01");
  assert.equal(rejectedTx.ok, false);
  assert.equal(rejectedTx.status, 403);
  assert.match(rejectedTx.reason, /tx_max_value/);

  const stats = client.getStatsSnapshot();
  assert.equal(stats.authRequests, 1);
  assert.equal(stats.secretRequests, 1);
  assert.equal(stats.secretCacheHits, 1);
  assert.equal(stats.intentRequests, 2);
  assert.equal(stats.totalRequests, 4);
  assert.equal(stats.rejections403, 1);
});

test("OneClawClient refreshes JWT once when receiving 401", async () => {
  let tokenVersion = 0;
  let secretAttempts = 0;

  const mockFetch = async (url, init) => {
    if (url.endsWith("/v1/auth/agent-token")) {
      tokenVersion += 1;
      return new Response(
        JSON.stringify({ access_token: `eyJmock.token.v${tokenVersion}`, expires_in: 900 }),
        { status: 200 }
      );
    }
    if (url.includes("/secrets/api-keys/discord")) {
      secretAttempts += 1;
      if (init.headers.Authorization === "Bearer eyJmock.token.v1") {
        return new Response(JSON.stringify({ detail: "Token expired" }), { status: 401 });
      }
      return new Response(JSON.stringify({ value: "fresh_discord_token" }), { status: 200 });
    }
    return new Response("not found", { status: 404 });
  };

  const client = new OneClawClient(CLIENT_CONFIG, mockFetch);
  const secret = await client.getSecret("api-keys/discord");
  assert.equal(secret, "fresh_discord_token");
  assert.equal(tokenVersion, 2);
  assert.equal(secretAttempts, 2);
});
