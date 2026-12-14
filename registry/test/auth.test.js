import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { createUser, loginUser, authenticate } from "../src/auth.js";
import { openDatabase } from "../src/db.js";
import { RegistryError } from "../src/errors.js";

function tempDir() {
  return mkdtempSync(path.join(os.tmpdir(), "manifold-registry-"));
}

test("accounts hash passwords and keep every issued token", () => {
  const dir = tempDir();
  const db = openDatabase(dir);
  try {
    assert.equal(db.prepare("PRAGMA journal_mode").get().journal_mode, "wal");
    assert.equal(db.prepare("PRAGMA foreign_keys").get().foreign_keys, 1);
    assert.equal(statSync(path.join(dir, "registry.sqlite")).mode & 0o777, 0o600);
    assert.equal(statSync(dir).mode & 0o777, 0o700);
    assert.equal(statSync(path.join(dir, "tarballs")).mode & 0o777, 0o700);
    assert.deepEqual(createUser(db, { name: "manifold", password: "test-password" }), { name: "manifold" });
    assert.throws(
      () => createUser(db, { name: "manifold", password: "test-password" }),
      (err) => err instanceof RegistryError && err.status === 409 && err.message === "user exists",
    );
    assert.throws(
      () => createUser(db, { name: "other", password: "1234567" }),
      (err) => err instanceof RegistryError && err.status === 400 && err.message === "invalid field password",
    );
    const first = loginUser(db, { name: "manifold", password: "test-password" });
    const second = loginUser(db, { name: "manifold", password: "test-password" });
    assert.equal(first.token.length, 43);
    assert.equal(second.token.length, 43);
    assert.notEqual(first.token, second.token);
    assert.deepEqual(authenticate(db, `Bearer ${first.token}`), { id: 1, name: "manifold" });
    assert.deepEqual(authenticate(db, `Bearer ${second.token}`), { id: 1, name: "manifold" });
    assert.throws(
      () => loginUser(db, { name: "manifold", password: "wrong-password" }),
      (err) => err.status === 401 && err.message === "invalid login",
    );
    assert.throws(
      () => loginUser(db, { name: "missing", password: "test-password" }),
      (err) => err.status === 401 && err.message === "invalid login",
    );
    assert.throws(
      () => authenticate(db, "bearer " + first.token),
      (err) => err.status === 401 && err.message === "authentication required",
    );
    const rows = db.prepare(
      "SELECT token_hash, password_hash, password_salt FROM tokens JOIN users",
    ).all();
    assert.equal(rows.length, 2);
    const stored = Buffer.concat(rows.flatMap((row) => [
      Buffer.from(row.token_hash),
      Buffer.from(row.password_hash),
      Buffer.from(row.password_salt),
    ]));
    assert.equal(stored.includes(Buffer.from(first.token)), false);
    assert.equal(stored.includes(Buffer.from(second.token)), false);
    assert.equal(stored.includes(Buffer.from("test-password")), false);
    const hashes = rows.map((row) => Buffer.from(row.token_hash));
    const expected = [first.token, second.token].map((token) => createHash("sha256").update(token, "utf8").digest());
    assert.equal(hashes.some((hash) => hash.equals(expected[0])), true);
    assert.equal(hashes.some((hash) => hash.equals(expected[1])), true);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("openDatabase refuses a symlink data directory and a symlink tarballs directory", () => {
  const parent = tempDir();
  try {
    const real = path.join(parent, "real");
    const link = path.join(parent, "link");
    mkdirSync(real);
    symlinkSync(real, link);
    assert.throws(
      () => openDatabase(link),
      (err) => err.code === "ERR_SYMLINK" && err.message === "data directory must not be a symlink",
    );
    const data = path.join(parent, "data");
    mkdirSync(data);
    symlinkSync(real, path.join(data, "tarballs"));
    assert.throws(
      () => openDatabase(data),
      (err) => err.code === "ERR_SYMLINK" && err.message === "data directory must not be a symlink",
    );
    const plain = path.join(parent, "plain");
    mkdirSync(plain);
    mkdirSync(path.join(plain, "tarballs"));
    const outside = path.join(parent, "outside.sqlite");
    writeFileSync(outside, "secret");
    symlinkSync(outside, path.join(plain, "registry.sqlite"));
    assert.throws(
      () => openDatabase(plain),
      (err) => err.code === "ERR_SYMLINK" && err.message === "registry database must not be a symlink",
    );
    assert.equal(statSync(outside).isFile(), true);
  } finally {
    rmSync(parent, { recursive: true, force: true });
  }
});

test("login shape errors stay 400", () => {
  const dir = tempDir();
  const db = openDatabase(dir);
  try {
    createUser(db, { name: "manifold", password: "test-password" });
    assert.throws(
      () => loginUser(db, { name: "manifold" }),
      (err) => err.status === 400 && err.message === "missing field password",
    );
    assert.throws(
      () => loginUser(db, { name: "No", password: "test-password" }),
      (err) => err.status === 400 && err.message === "invalid name",
    );
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
