const registeredSecrets = new Set();

/**
 * Registers a sensitive string so any logged or error output redacts it automatically.
 * @param {string | undefined | null} value
 */
export function registerSecret(value) {
  if (typeof value === "string" && value.length >= 6) {
    registeredSecrets.add(value);
  }
}

/**
 * Masks a secret for terminal display without exposing key material.
 * @param {string | undefined | null} value
 * @returns {string}
 */
export function maskSecret(value) {
  if (!value || typeof value !== "string") return "[unset]";
  if (value.length <= 8) return "****";
  return `${value.slice(0, 4)}****${value.slice(-4)}`;
}

/**
 * Redacts all registered secrets and common 1Claw/JWT token patterns from text.
 * @param {unknown} input
 * @returns {string}
 */
export function redact(input) {
  let text = input instanceof Error ? input.stack || input.message : String(input ?? "");
  for (const secret of registeredSecrets) {
    if (text.includes(secret)) {
      text = text.split(secret).join("[REDACTED]");
    }
  }
  text = text.replace(/ocv_[A-Za-z0-9_-]{8,}/g, "ocv_[REDACTED]");
  text = text.replace(/1ck_[A-Za-z0-9_-]{8,}/g, "1ck_[REDACTED]");
  text = text.replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, "[REDACTED_JWT]");
  return text;
}
