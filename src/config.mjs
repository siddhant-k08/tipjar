import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { registerSecret } from "./utils/redact.mjs";

const REQUIRED_VARS = ["ONECLAW_API_KEY", "ONECLAW_AGENT_ID", "VAULT_ID"];
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Loads KEY=VALUE pairs from a local .env file into process.env without overwriting existing vars.
 * @param {string} [envPath]
 */
export function loadDotEnv(envPath = resolve(process.cwd(), ".env")) {
  if (!existsSync(envPath)) return;
  const raw = readFileSync(envPath, "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

/**
 * Parses and validates runtime configuration from environment variables.
 * Fails fast on missing required credentials or invalid non-secret settings.
 * @param {NodeJS.ProcessEnv} [env]
 */
export function loadConfig(env = process.env) {
  const missing = REQUIRED_VARS.filter((name) => !env[name] || !env[name].trim());
  if (missing.length > 0) {
    throw new Error(
      `Missing required environment variable(s): ${missing.join(", ")}. Copy .env.example to .env and fill them in.`
    );
  }

  const oneclawApiKey = env.ONECLAW_API_KEY.trim();
  const oneclawAgentId = env.ONECLAW_AGENT_ID.trim();
  const vaultId = env.VAULT_ID.trim();

  registerSecret(oneclawApiKey);

  if (!UUID_REGEX.test(oneclawAgentId)) {
    throw new Error("ONECLAW_AGENT_ID must be a valid UUID.");
  }
  if (!UUID_REGEX.test(vaultId)) {
    throw new Error("VAULT_ID must be a valid UUID.");
  }

  const enableTx = (env.ENABLE_TX ?? "").trim().toLowerCase() === "true";
  const cooldownSeconds = Number.parseInt((env.TIP_COOLDOWN_SECONDS ?? "60").trim(), 10);
  if (!Number.isFinite(cooldownSeconds) || cooldownSeconds < 0) {
    throw new Error("TIP_COOLDOWN_SECONDS must be a non-negative integer.");
  }

  const baseUrl = (env.ONECLAW_BASE_URL ?? "https://api.1claw.co").trim().replace(/\/+$/, "");
  const discordSecretPath = (env.ONECLAW_DISCORD_SECRET_PATH ?? "api-keys/discord").trim().replace(/^\/+/, "");
  const signingKeyPath = (env.ONECLAW_SIGNING_KEY_PATH ?? "").trim() || undefined;
  const guildId = (env.DISCORD_GUILD_ID ?? "").trim() || undefined;
  const dataFile = resolve(process.cwd(), (env.TIPJAR_DATA_FILE ?? "./data/registrations.json").trim());

  return {
    oneclaw: {
      baseUrl,
      apiKey: oneclawApiKey,
      agentId: oneclawAgentId,
      vaultId,
      discordSecretPath,
      signingKeyPath,
    },
    enableTx,
    guildId,
    dataFile,
    cooldownMs: cooldownSeconds * 1000,
    guardrails: {
      allowedChain: (env.GUARDRAIL_ALLOWED_CHAIN ?? "sepolia").trim(),
      maxTxEth: (env.GUARDRAIL_MAX_TX_ETH ?? "0.001").trim(),
      dailyCapEth: (env.GUARDRAIL_DAILY_CAP_ETH ?? "0.005").trim(),
      rawDigestSigning: (env.GUARDRAIL_RAW_DIGEST_SIGNING ?? "denied").trim(),
      allowlistNote: (
        env.GUARDRAIL_ALLOWLIST_NOTE ?? "Enforced server-side by 1Claw (tx_to_allowlist)"
      ).trim(),
    },
  };
}
