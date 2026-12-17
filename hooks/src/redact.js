import { LIMITS, REDACTED } from "./constants.js";

const SENSITIVE_KEY = /^(?:api[_-]?key|x[-_]api[-_]key|secret(?:[_-]key)?|token|password|passwd|pwd|authorization|access[_-]?token|refresh[_-]?token|client[_-]secret|aws[_-]secret[_-]access[_-]key|private[_-]key)$/i;

const MARK = Object.freeze({ redacted: true });

/**
 * @returns {RegExp[]}
 */
function freshPatterns() {
  return [
    /AKIA[0-9A-Z]{16}/g,
    /ghp_[A-Za-z0-9]{36}/g,
    /github_pat_[A-Za-z0-9_]{20,}/g,
    /xox[baprs]-[A-Za-z0-9-]{10,}/g,
    /sk-[A-Za-z0-9_-]{20,}/g,
    /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
    /["']?(?:x[-_]api[-_]key|aws[_-]secret[_-]access[_-]key|private[_-]key|client[_-]secret|access[_-]?token|refresh[_-]?token|api[_-]?key|secret(?:[_-]key)?|authorization|password|passwd|pwd|token)["']?\s*[:=]\s*(?:"[^"]*"|'[^']*'|Bearer\s+\S+|\S+)/gi
  ];
}

/**
 * @param {Array<{ value?: unknown }>} secrets
 * @returns {string[]}
 */
function configuredSecrets(secrets) {
  const values = [];
  for (const entry of secrets) {
    if (typeof entry?.value === "string" && entry.value.length >= LIMITS.minSecretLength) {
      values.push(entry.value);
    }
  }
  values.sort((left, right) => right.length - left.length);
  return values;
}

/**
 * @param {unknown[]} parts
 * @returns {string}
 */
function joinParts(parts) {
  let out = "";
  for (const part of parts) out += typeof part === "string" ? part : REDACTED;
  return out;
}

/**
 * @param {unknown[]} parts
 * @param {string} secret
 * @returns {unknown[]}
 */
function applySecret(parts, secret) {
  const next = [];
  for (const part of parts) {
    if (typeof part !== "string") {
      next.push(part);
      continue;
    }
    const chunks = part.split(secret);
    for (let index = 0; index < chunks.length; index += 1) {
      if (index > 0) next.push(MARK);
      if (chunks[index] !== "") next.push(chunks[index]);
    }
  }
  return next;
}

/**
 * @param {unknown[]} parts
 * @returns {unknown[]}
 */
function applyPatterns(parts) {
  for (const pattern of freshPatterns()) {
    const next = [];
    for (const part of parts) {
      if (typeof part !== "string") {
        next.push(part);
        continue;
      }
      pattern.lastIndex = 0;
      let cursor = 0;
      for (const match of part.matchAll(pattern)) {
        const index = match.index ?? 0;
        if (match[0].length === 0) break;
        if (index > cursor) next.push(part.slice(cursor, index));
        next.push(MARK);
        cursor = index + match[0].length;
      }
      if (cursor < part.length) next.push(part.slice(cursor));
    }
    parts = next;
  }
  return parts;
}

/**
 * @param {string} text
 * @param {string | null} key
 * @param {string[]} secretValues
 * @returns {string}
 */
function redactString(text, key, secretValues) {
  if (typeof key === "string" && SENSITIVE_KEY.test(key)) return REDACTED;
  let parts = [text];
  for (const secret of secretValues) parts = applySecret(parts, secret);
  return joinParts(applyPatterns(parts));
}

/**
 * @param {unknown} value
 * @param {Array<{ name: string, value: string }>} secrets
 * @returns {unknown}
 */
export function redactValue(value, secrets) {
  const secretValues = configuredSecrets(secrets);
  return walk(value, null, secretValues);
}

/**
 * Own-property assignment. A key named `__proto__` must not change the prototype.
 * @param {object} target
 * @param {string} key
 * @param {unknown} value
 */
function assignOwn(target, key, value) {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true
  });
}

/**
 * @param {unknown} value
 * @param {string | null} key
 * @param {string[]} secretValues
 * @returns {unknown}
 */
function walk(value, key, secretValues) {
  if (typeof key === "string" && SENSITIVE_KEY.test(key)) return REDACTED;
  if (typeof value === "string") return redactString(value, key, secretValues);
  if (Array.isArray(value)) return value.map((item) => walk(item, null, secretValues));
  if (value !== null && typeof value === "object") {
    const out = {};
    for (const [childKey, childValue] of Object.entries(value)) {
      const safeKey = secretValues.includes(childKey) ? REDACTED : childKey;
      if (Object.hasOwn(out, safeKey)) continue;
      assignOwn(out, safeKey, walk(childValue, childKey, secretValues));
    }
    return out;
  }
  return value;
}
