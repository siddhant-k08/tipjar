# tipjar

A Discord bot built on Node.js 20+ (ESM) that sends Ethereum Sepolia testnet tips through the **1Claw Intents API**, with secrets stored in a 1Claw vault and spend guardrails enforced server-side.

## What It Demonstrates

1. **Zero local secrets for the bot token**: Only `ONECLAW_API_KEY`, `ONECLAW_AGENT_ID`, and `VAULT_ID` are placed in `.env`. The Discord bot token lives in the 1Claw vault at `api-keys/discord` and is fetched once at startup.
2. **Non-custodial transaction signing via 1Claw Intents**: The bot submits transaction intents (`POST /v1/agents/{agent_id}/transactions` with `chain: "sepolia"`). 1Claw decrypts the signing key inside the vault/HSM boundary, signs, and broadcasts without ever exposing the private key.
3. **Server-side guardrails (never bypassed in code)**:
   - Recipient allowlist (`tx_to_allowlist`)
   - Per-transaction cap (`0.001 ETH` via `tx_max_value`)
   - Calendar-day spend cap (`0.005 ETH` via `tx_daily_limit`)
   - Chain restriction (`sepolia` via `tx_allowed_chains`)
   - Raw/blind digest signing denied (`raw_signing_enabled: false`, `raw_signing_policy: "deny"`)
4. **Free-tier friendly request budgeting**:
   - In-memory JWT caching (`expires_in: 900s` refreshed only within 30s of expiry)
   - In-memory secret caching (`api-keys/discord` fetched once at startup)
   - Zero background polling (if polling is ever added, never faster than 60s)
   - Per-user 60s cooldown on `/tip`
   - Full 1Claw API request counter printed at exit
5. **Safe defaults**: Dry-run mode by default (`DRY RUN` embed with exact intent JSON). Live Sepolia sends require `ENABLE_TX=true`.

> **1Claw Free tier note**: Per 1Claw's documented tier limits, the Free plan includes **1 vault, 10 secrets, 1 agent, 100 API calls/mo, 10 signatures/mo, and 10 wallets** (with transaction signing included). Use dry-run mode while testing Discord flows so you save your live signature and API quota for recording the demo.

---

## Architecture

```mermaid
flowchart LR
    U["Discord User"] -->|"/register, /tip, /limits"| D["Discord Gateway"]
    D --> B["tipjar Bot (Node.js 20+ ESM)"]
    B -->|"1. POST /v1/auth/agent-token (cached JWT)"| C["1Claw API"]
    B -->|"2. GET /v1/vaults/:id/secrets/api-keys/discord (once at startup)"| C
    B <-->|"Read/Write public addresses"| S["data/registrations.json"]
    B -->|"3. POST /v1/agents/:id/transactions (chain: sepolia)"| I["1Claw Intents API"]
    I -->|"Enforce tx_to_allowlist, tx_max_value, tx_daily_limit"| G["Guardrails & HSM Signer"]
    G -->|"403 Forbidden (exact detail)"| B
    G -->|"Sign & broadcast (tx_hash)"| R["Ethereum Sepolia RPC"]
    R -->|"sepolia.etherscan.io/tx/..."| B
```

### Project Structure

```text
src/
  config.mjs           # .env loader and fail-fast config validation
  index.mjs            # Startup orchestration, command sync, graceful exit stats
  utils/
    redact.mjs         # Secret masking and log/error redaction
    logger.mjs         # Red/white 1Claw ASCII banner and ANSI logger
  crypto/
    keccak256.mjs      # Pure-ESM Keccak-256 hash primitive
    eip55.mjs          # Strict EIP-55 checksum validator
  services/
    store.mjs          # Atomic JSON persistence for registered Sepolia addresses
    oneclaw.mjs        # 1Claw REST client with JWT/secret cache and request counter
  bot/
    embeds.mjs         # Discord embed builders (dry run, live tx, 403, limits)
    commands.mjs       # /register, /tip, /limits slash commands and 60s cooldown
test/
  eip55.test.mjs
  config-logger.test.mjs
  oneclaw.test.mjs
  commands.test.mjs
```

---

## Slash Commands

- `/register <address>`: Validates the EIP-55 mixed-case checksum and saves the user's public Sepolia address to `data/registrations.json`.
- `/tip @user <amount>`: Looks up `@user`'s registered address and enforces a 60s per-user cooldown.
  - When `ENABLE_TX` is not `true`: replies with a **DRY RUN** embed containing the intent JSON (0 1Claw Intents calls).
  - When `ENABLE_TX=true`: submits the intent to 1Claw (`chain: "sepolia"`). Replies with a **green** embed and `sepolia.etherscan.io` link on success, or a **red** embed with the exact 1Claw `detail` rejection message on HTTP 403.
- `/limits`: Displays the configured guardrails from local non-secret config (0 1Claw API calls).

### How `/register` Relates to 1Claw's Recipient Allowlist

1Claw Intents enforces `tx_to_allowlist` on the server before signing any transaction. `tipjar` intentionally **does not** filter `/register` locally or bypass 1Claw's allowlist in code:

- Any Discord user can run `/register <checksummed_address>` to store their public address in `data/registrations.json`.
- If someone runs `/tip @user` before `@user` runs `/register`, the bot stops locally (there is no address to pass to 1Claw, saving a 1Claw API call).
- Once `@user` is registered in Discord, `/tip @user` submits the intent to 1Claw:
  - If `@user`'s address **has not** been added to the agent's `tx_to_allowlist`, 1Claw rejects the transaction with **HTTP 403** (`Destination address ... is not in tx_to_allowlist`), and the bot surfaces that exact 403 reason in a red embed.
  - To approve a registered user for live tips, an admin adds their address to `tx_to_allowlist` in 1Claw (see the admin step below).

---

## Setup Steps

### Prerequisites

- **Node.js 20+**
- A **Discord application & bot** (from the Discord Developer Portal) invited to your test server with `bot` and `applications.commands` scopes.
- A **1Claw account** and `@1claw/cli` (or the 1Claw Dashboard + `curl`).
- A small amount of **Sepolia ETH** in your 1Claw agent's Ethereum signing address for gas and tips.

### 1. Install dependencies

```bash
npm install
```

### 2. Provision 1Claw Vault, Discord Bot Token Secret, Agent, Signing Key, and Guardrails

You can perform this via the 1Claw CLI (`npm install -g @1claw/cli`) or REST API:

```bash
# Log in as human admin
1claw login

# Create a vault (note the returned VAULT_ID)
1claw vault create "tipjar-vault"

# Store the Discord bot token in the vault at api-keys/discord
1claw secret set api-keys/discord --vault <VAULT_ID> --value "<DISCORD_BOT_TOKEN>" --type api_key
```

Create the agent with Intents API enabled and configure the required guardrails (replace `<ALLOWLISTED_ADDRESS>` with your approved Sepolia recipient address):

```bash
1claw agent create tipjar-bot \
  --intents-api \
  --tx-allowed-chains sepolia \
  --tx-to-allowlist <ALLOWLISTED_ADDRESS> \
  --tx-max-value 0.001 \
  --tx-daily-limit 0.005
```

Note the printed **Agent ID** (`ONECLAW_AGENT_ID`) and one-time **Agent API key** (`ocv_...` for `ONECLAW_API_KEY`).

Provision the agent's HSM-backed Ethereum signing key (which automatically serves `sepolia` as well):

```bash
1claw agent keys create <AGENT_ID> --chain ethereum
```

Copy the returned `address` and fund it with a small amount of Sepolia ETH from a Sepolia faucet.

Grant the agent read access to `api-keys/discord` (replace `<VAULT_ID>` and `<AGENT_ID>` and `<HUMAN_JWT>`):

```bash
curl -s -X POST "https://api.1claw.co/v1/vaults/<VAULT_ID>/policies" \
  -H "Authorization: Bearer <HUMAN_JWT>" \
  -H "Content-Type: application/json" \
  -d '{
    "secret_path_pattern": "api-keys/discord",
    "principal_type": "agent",
    "principal_id": "<AGENT_ID>",
    "permissions": ["read"]
  }'
```

Verify raw digest signing is denied (off by default on new agents, and explicitly enforce `raw_signing_enabled: false` and `raw_signing_policy: "deny"` via `PATCH /v1/agents/<AGENT_ID>` if needed):

```bash
curl -s -X PATCH "https://api.1claw.co/v1/agents/<AGENT_ID>" \
  -H "Authorization: Bearer <HUMAN_JWT>" \
  -H "Content-Type: application/json" \
  -d '{
    "intents_api_enabled": true,
    "tx_allowed_chains": ["sepolia"],
    "tx_to_allowlist": ["<ALLOWLISTED_ADDRESS>"],
    "tx_max_value": "0.001",
    "tx_daily_limit": "0.005",
    "raw_signing_enabled": false,
    "raw_signing_policy": "deny"
  }'
```

[SCREENSHOT: 1Claw Dashboard showing the tipjar-bot agent guardrails (sepolia, 0.001 ETH max tx, 0.005 ETH daily cap, allowlist, raw signing disabled)]

### Admin Step: Approving a Newly Registered User's Address

When a Discord user registers an address via `/register <address>` and you want them to receive live tips, add their address to `tx_to_allowlist` using the CLI (include all currently approved addresses, comma-separated):

```bash
1claw agent update <AGENT_ID> \
  --tx-to-allowlist <EXISTING_APPROVED_ADDRESS>,<NEW_USER_ADDRESS>
```

### 3. Configure `.env`

```bash
cp .env.example .env
```

Edit `.env` with your `ONECLAW_API_KEY`, `ONECLAW_AGENT_ID`, `VAULT_ID`, and optional `DISCORD_GUILD_ID` (recommended for instant slash command sync). Keep `ENABLE_TX=false` first to verify dry-run mode.

### 4. Run Tests & Start the Bot

```bash
npm test
npm start
```

[SCREENSHOT: Terminal showing the red/white 1Claw ASCII banner, masked credentials, Discord token loaded from vault, and bot online]

---

## Demo Scenarios

Verify dry-run mode first (`ENABLE_TX=false`), then set `ENABLE_TX=true` in `.env` and restart `npm start` for the live scenarios below.

### Scenario 1: Successful Tip (Green Embed)

1. User A registers an address that is in `tx_to_allowlist`: `/register 0xApprovedAddress...`
2. User B runs `/tip @UserA 0.0005`
3. **Expected**: Green Discord embed with `Status: broadcast`, 1Claw Tx ID, and clickable `https://sepolia.etherscan.io/tx/<tx_hash>` link.

[SCREENSHOT: Discord green embed showing successful 0.0005 ETH Sepolia tip and Etherscan Sepolia link]

### Scenario 2: Tip to an Unregistered User (403)

Show both sides of registration vs. 1Claw allowlist:
- **Unregistered in Discord**: Run `/tip @NeverRegisteredUser 0.0005`. The bot warns immediately without spending a 1Claw API call.
- **Unregistered in 1Claw Allowlist (403)**: User C runs `/register 0xUnapprovedAddress...` (a valid checksummed address not in `tx_to_allowlist`). User B runs `/tip @UserC 0.0005`.
- **Expected**: Red Discord embed (`1Claw Guardrail Rejection (403)`) displaying the exact 1Claw 403 `detail` stating the destination is not in `tx_to_allowlist`.

[SCREENSHOT: Discord red embed showing 403 rejection for an address not in 1Claw tx_to_allowlist]

### Scenario 3: Tip Above Per-Tx Cap (403)

1. Wait 60s for the per-user cooldown.
2. Run `/tip @UserA 0.002` (above the `0.001 ETH` `tx_max_value` cap).
3. **Expected**: Red Discord embed (`1Claw Guardrail Rejection (403)`) displaying the exact 1Claw 403 `detail` explaining the value exceeds `tx_max_value`.

[SCREENSHOT: Discord red embed showing 403 rejection for exceeding the 0.001 ETH per-tx cap]

### Scenario 4: Daily Cap Being Hit (403)

With `tx_max_value = 0.001` and `tx_daily_limit = 0.005`:
1. Send 5 tips of `0.001 ETH` spaced 60s apart (total `0.005 ETH` spent today in UTC; check `/limits` during the cooldown).
2. On the 6th tip (`/tip @UserA 0.001`), 1Claw's daily spend ledger blocks the transaction.
3. **Expected**: Red Discord embed (`1Claw Guardrail Rejection (403)`) displaying the exact 1Claw 403 `detail` stating the transaction would exceed `tx_daily_limit` (`0.005 ETH`).

[SCREENSHOT: Discord red embed showing 403 rejection when the 0.005 ETH daily cap is hit]

---

## How to Record the Demo

1. **Before recording**:
   - Confirm your agent's Ethereum signing address has at least `0.01 Sepolia ETH` (to cover 5 x `0.001 ETH` tips plus gas).
   - Prepare two Discord accounts in your test server: `UserA` (address in `tx_to_allowlist`) and `UserC` (valid checksummed address NOT in `tx_to_allowlist`).
   - Run `/limits` once and capture a clean terminal startup showing the red/white `1Claw` ASCII banner.
2. **Record in order to stay inside Free tier quotas** (1 auth + 1 secret fetch + ~8 intent calls = ~10 API calls total):
   - **Clip 1 (Dry Run)**: Start with `ENABLE_TX=false`. Run `/limits` and `/tip @UserA 0.0005` to show the amber `DRY RUN` intent JSON embed.
   - **Clip 2 (Live Success)**: Switch to `ENABLE_TX=true`, restart `npm start`, and run `/tip @UserA 0.0005`. Open the Etherscan Sepolia link in the embed to show the live transaction.
   - **Clip 3 (Allowlist 403)**: Have `UserC` run `/register <unapproved_address>`. Wait out the 60s cooldown, then run `/tip @UserC 0.0005` to capture the red 403 embed.
   - **Clip 4 (Per-Tx Cap 403)**: After 60s, run `/tip @UserA 0.002` to capture the `tx_max_value` 403 embed.
   - **Clip 5 (Daily Cap 403 & Exit Counter)**: Send `0.001 ETH` tips to `@UserA` until `0.005 ETH` is reached for the UTC day, trigger one more `0.001 ETH` tip for the daily cap 403 embed, then press `Ctrl+C` in the terminal to capture the `1Claw API usage summary` counter at exit.

[SCREENSHOT: Terminal showing Ctrl+C graceful shutdown and the 1Claw API usage summary request counter]
