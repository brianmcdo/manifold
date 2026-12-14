import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { RegistryError } from "./errors.js";
import { LIMITS, SCRYPT_PARAMS } from "./limits.js";
import { isUserName } from "./names.js";

const ABSENT_SALT = randomBytes(16);
const ABSENT_PASSWORD_HASH = randomBytes(32);
const DUMMY_TOKEN_HASH = createHash("sha256").update("manifold-registry-absent-token", "utf8").digest();
const MISSING_TOKEN_HASH = randomBytes(32);
const TOKEN_HEADER = /^Bearer [A-Za-z0-9_-]{43}$/;

function scrypt(password, salt, params) {
  return scryptSync(password, salt, params.keylen, {
    N: params.N,
    r: params.r,
    p: params.p,
    maxmem: params.maxmem,
  });
}

function uniqueViolation(err) {
  return err && err.code === "ERR_SQLITE_ERROR" && err.errcode === 2067;
}

function checkPasswordShape(password) {
  if (typeof password !== "string"
    || password.length < LIMITS.passwordMin
    || password.length > LIMITS.passwordMax) {
    throw new RegistryError(400, "invalid field password");
  }
}

export function createUser(db, input) {
  if (!isUserName(input?.name)) throw new RegistryError(400, "invalid name");
  if (!Object.hasOwn(input, "password") || input.password === undefined) {
    throw new RegistryError(400, "missing field password");
  }
  checkPasswordShape(input.password);
  const salt = randomBytes(16);
  const hash = scrypt(input.password, salt, SCRYPT_PARAMS);
  try {
    db.prepare(
      `INSERT INTO users (name, password_salt, password_hash, scrypt_n, scrypt_r, scrypt_p, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      input.name,
      salt,
      hash,
      SCRYPT_PARAMS.N,
      SCRYPT_PARAMS.r,
      SCRYPT_PARAMS.p,
      new Date().toISOString(),
    );
  } catch (err) {
    if (uniqueViolation(err)) throw new RegistryError(409, "user exists");
    throw err;
  }
  return { name: input.name };
}

export function loginUser(db, input) {
  if (!isUserName(input?.name)) throw new RegistryError(400, "invalid name");
  if (!Object.hasOwn(input, "password") || input.password === undefined) {
    throw new RegistryError(400, "missing field password");
  }
  checkPasswordShape(input.password);
  const row = db.prepare(
    "SELECT id, password_salt, password_hash, scrypt_n, scrypt_r, scrypt_p FROM users WHERE name = ?",
  ).get(input.name);
  const salt = row ? Buffer.from(row.password_salt) : ABSENT_SALT;
  const params = row
    ? { N: row.scrypt_n, r: row.scrypt_r, p: row.scrypt_p, keylen: SCRYPT_PARAMS.keylen, maxmem: SCRYPT_PARAMS.maxmem }
    : SCRYPT_PARAMS;
  const hash = scrypt(input.password, salt, params);
  const expected = row ? Buffer.from(row.password_hash) : ABSENT_PASSWORD_HASH;
  const match = hash.length === expected.length && timingSafeEqual(hash, expected);
  if (!row || !match) throw new RegistryError(401, "invalid login");
  const token = randomBytes(32).toString("base64url");
  const tokenHash = createHash("sha256").update(token, "utf8").digest();
  db.prepare(
    "INSERT INTO tokens (user_id, token_hash, created_at) VALUES (?, ?, ?)",
  ).run(Number(row.id), tokenHash, new Date().toISOString());
  return { token, name: input.name };
}

export function authenticate(db, authorizationHeader) {
  const header = typeof authorizationHeader === "string" ? authorizationHeader : "";
  const ok = TOKEN_HEADER.test(header);
  const computed = ok
    ? createHash("sha256").update(header.slice("Bearer ".length), "utf8").digest()
    : DUMMY_TOKEN_HASH;
  const row = ok
    ? db.prepare("SELECT user_id, token_hash FROM tokens WHERE token_hash = ?").get(computed)
    : undefined;
  const stored = row ? Buffer.from(row.token_hash) : MISSING_TOKEN_HASH;
  const equal = stored.length === computed.length && timingSafeEqual(stored, computed);
  if (!row || !equal) throw new RegistryError(401, "authentication required");
  const user = db.prepare("SELECT id, name FROM users WHERE id = ?").get(row.user_id);
  if (!user) throw new RegistryError(401, "authentication required");
  return { id: Number(user.id), name: user.name };
}
