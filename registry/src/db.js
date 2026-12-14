import { chmodSync, lstatSync, mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export const SCHEMA_SQL = `
CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  password_salt BLOB NOT NULL,
  password_hash BLOB NOT NULL,
  scrypt_n INTEGER NOT NULL,
  scrypt_r INTEGER NOT NULL,
  scrypt_p INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE tokens (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  token_hash BLOB NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);

CREATE TABLE packages (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  owner_id INTEGER NOT NULL REFERENCES users(id),
  agent INTEGER NOT NULL CHECK (agent IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE versions (
  id INTEGER PRIMARY KEY,
  package_id INTEGER NOT NULL REFERENCES packages(id),
  version TEXT NOT NULL,
  description TEXT NOT NULL,
  author TEXT NOT NULL,
  license TEXT NOT NULL,
  keywords TEXT NOT NULL,
  readme TEXT NOT NULL,
  manifest TEXT,
  integrity TEXT NOT NULL,
  sha512_hex TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (package_id, version)
);
`;

function assertNotSymlink(dir, message = "data directory must not be a symlink") {
  let stat;
  try {
    stat = lstatSync(dir);
  } catch (err) {
    if (err.code === "ENOENT") return;
    throw err;
  }
  if (stat.isSymbolicLink()) {
    const error = new Error(message);
    error.code = "ERR_SYMLINK";
    throw error;
  }
}

export function openDatabase(dataDir) {
  const root = path.resolve(dataDir);
  assertNotSymlink(root);
  mkdirSync(root, { recursive: true, mode: 0o700 });
  chmodSync(root, 0o700);
  const tarballs = path.join(root, "tarballs");
  assertNotSymlink(tarballs);
  mkdirSync(tarballs, { recursive: true, mode: 0o700 });
  chmodSync(tarballs, 0o700);
  const dbPath = path.join(root, "registry.sqlite");
  assertNotSymlink(dbPath, "registry database must not be a symlink");
  const db = new DatabaseSync(dbPath);
  chmodSync(dbPath, 0o600);
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec("PRAGMA busy_timeout = 5000");
  const users = db.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'users'",
  ).get();
  if (!users) db.exec(SCHEMA_SQL);
  return db;
}
