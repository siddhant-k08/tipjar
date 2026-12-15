import { randomUUID } from "node:crypto";
import { log } from "../utils/logger.mjs";
import { redact, registerSecret } from "../utils/redact.mjs";

export const MIN_POLL_INTERVAL_MS = 60_000;
const JWT_REFRESH_BUFFER_MS = 30_000;

/**
 * Lightweight 1Claw REST client using only documented endpoints:
 * - POST /v1/auth/agent-token
 * - GET  /v1/vaults/{vault_id}/secrets/{path}
 * - POST /v1/agents/{agent_id}/transactions
 */
export class OneClawClient {
  /**
   * @param {{ baseUrl: string, apiKey: string, agentId: string, vaultId: string, signingKeyPath?: string }} config
   * @param {typeof globalThis.fetch} [fetchImpl]
   */
  constructor(config, fetchImpl = globalThis.fetch) {
    this.baseUrl = config.baseUrl;
    this.apiKey = config.apiKey;
    this.agentId = config.agentId;
    this.vaultId = config.vaultId;
    this.signingKeyPath = config.signingKeyPath;
    this.fetch = fetchImpl;

    /** @type {{ token: string, expiresAtMs: number } | null} */
    this.jwtCache = null;
    /** @type {Promise<string> | null} */
    this.jwtInFlight = null;
    /** @type {Map<string, string>} */
    this.secretCache = new Map();

    this.stats = {
      totalRequests: 0,
      authRequests: 0,
      secretRequests: 0,
      intentRequests: 0,
      jwtCacheHits: 0,
      secretCacheHits: 0,
      rejections403: 0,
    };
  }

  /**
   * Returns a cached JWT or exchanges agent credentials via POST /v1/auth/agent-token.
   * @param {boolean} [forceRefresh]
   * @returns {Promise<string>}
   */
  async getAgentToken(forceRefresh = false) {
    const now = Date.now();
    if (!forceRefresh && this.jwtCache && now < this.jwtCache.expiresAtMs - JWT_REFRESH_BUFFER_MS) {
      this.stats.jwtCacheHits += 1;
      return this.jwtCache.token;
    }

    if (this.jwtInFlight) {
      return this.jwtInFlight;
    }

    this.jwtInFlight = (async () => {
      this.stats.totalRequests += 1;
      this.stats.authRequests += 1;

      const res = await this.fetch(`${this.baseUrl}/v1/auth/agent-token`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          agent_id: this.agentId,
          api_key: this.apiKey,
        }),
      });

      const body = await safeReadJson(res);
      if (!res.ok) {
        const reason = extractErrorDetail(body, res.status);
        throw new Error(`1Claw auth failed (${res.status}): ${redact(reason)}`);
      }

      if (!body || typeof body.access_token !== "string") {
        throw new Error("1Claw auth response did not include access_token.");
      }

      registerSecret(body.access_token);
      const expiresInSec = typeof body.expires_in === "number" ? body.expires_in : 900;
      this.jwtCache = {
        token: body.access_token,
        expiresAtMs: Date.now() + expiresInSec * 1000,
      };
      return this.jwtCache.token;
    })();

    try {
      return await this.jwtInFlight;
    } finally {
      this.jwtInFlight = null;
    }
  }

  /**
   * Executes an authenticated 1Claw request, refreshing the JWT once on 401.
   * @param {string} url
   * @param {RequestInit} options
   * @param {"secret" | "intent"} kind
   */
  async authenticatedFetch(url, options, kind) {
    let token = await this.getAgentToken(false);

    const runRequest = async (bearerToken) => {
      this.stats.totalRequests += 1;
      if (kind === "secret") this.stats.secretRequests += 1;
      if (kind === "intent") this.stats.intentRequests += 1;

      return this.fetch(url, {
        ...options,
        headers: {
          ...(options.headers ?? {}),
          Authorization: `Bearer ${bearerToken}`,
        },
      });
    };

    let res = await runRequest(token);
    if (res.status === 401) {
      this.jwtCache = null;
      token = await this.getAgentToken(true);
      res = await runRequest(token);
    }
    return res;
  }

  /**
   * Fetches a secret once from GET /v1/vaults/{vault_id}/secrets/{path} and caches it in memory.
   * @param {string} secretPath
   * @returns {Promise<string>}
   */
  async getSecret(secretPath) {
    const normalizedPath = secretPath.replace(/^\/+/, "");
    if (this.secretCache.has(normalizedPath)) {
      this.stats.secretCacheHits += 1;
      return /** @type {string} */ (this.secretCache.get(normalizedPath));
    }

    const encodedPath = normalizedPath.split("/").map(encodeURIComponent).join("/");
    const url = `${this.baseUrl}/v1/vaults/${encodeURIComponent(this.vaultId)}/secrets/${encodedPath}`;
    const res = await this.authenticatedFetch(url, { method: "GET" }, "secret");
    const body = await safeReadJson(res);

    if (!res.ok) {
      const reason = extractErrorDetail(body, res.status);
      throw new Error(`Failed to fetch secret "${normalizedPath}" (${res.status}): ${redact(reason)}`);
    }

    if (!body || typeof body.value !== "string" || body.value.length === 0) {
      throw new Error(`Secret "${normalizedPath}" returned an empty value.`);
    }

    registerSecret(body.value);
    this.secretCache.set(normalizedPath, body.value);
    return body.value;
  }

  /**
   * Builds the documented Intents API transaction payload for Sepolia.
   * @param {string} to
   * @param {string} valueEth
   */
  buildSepoliaIntentPayload(to, valueEth) {
    const payload = {
      chain: "sepolia",
      to,
      value: valueEth,
      data: "0x",
    };
    if (this.signingKeyPath) {
      payload.signing_key_path = this.signingKeyPath;
    }
    return payload;
  }

  /**
   * Submits a Sepolia tip transaction through POST /v1/agents/{agent_id}/transactions.
   * @param {string} to
   * @param {string} valueEth
   */
  async submitSepoliaTip(to, valueEth) {
    const payload = this.buildSepoliaIntentPayload(to, valueEth);
    const url = `${this.baseUrl}/v1/agents/${encodeURIComponent(this.agentId)}/transactions`;
    const res = await this.authenticatedFetch(
      url,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": randomUUID(),
        },
        body: JSON.stringify(payload),
      },
      "intent"
    );

    const body = await safeReadJson(res);

    if (res.status === 403) {
      this.stats.rejections403 += 1;
      return {
        ok: false,
        status: 403,
        reason: redact(extractErrorDetail(body, 403)),
        problem: body,
      };
    }

    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        reason: redact(extractErrorDetail(body, res.status)),
        problem: body,
      };
    }

    return {
      ok: true,
      status: res.status,
      tx: body,
    };
  }

  getStatsSnapshot() {
    return { ...this.stats };
  }

  printStats() {
    const s = this.stats;
    log.info(
      `1Claw API usage summary: total=${s.totalRequests} ` +
        `(auth=${s.authRequests}, secrets=${s.secretRequests}, intents=${s.intentRequests}, ` +
        `jwtCacheHits=${s.jwtCacheHits}, secretCacheHits=${s.secretCacheHits}, rejections403=${s.rejections403})`
    );
  }
}

async function safeReadJson(res) {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return { detail: text };
  }
}

function extractErrorDetail(body, status) {
  if (body && typeof body === "object") {
    if (typeof body.detail === "string" && body.detail.trim()) return body.detail.trim();
    if (typeof body.message === "string" && body.message.trim()) return body.message.trim();
    if (typeof body.error === "string" && body.error.trim()) return body.error.trim();
    if (typeof body.title === "string" && body.title.trim()) return body.title.trim();
  }
  return `HTTP ${status}`;
}
