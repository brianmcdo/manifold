import { randomBytes, timingSafeEqual } from "node:crypto";
import { closeSync, lstatSync, openSync, readFileSync, renameSync, rmSync, unlinkSync, writeSync } from "node:fs";
import { RegistryError } from "./errors.js";
import { LIMITS } from "./limits.js";
import { isAgentName, isLibraryName, encodePackageName, tarballFilename } from "./names.js";
import { isSemver, chooseLatest, sortVersionsNewestFirst } from "./semver.js";
import { authenticate } from "./auth.js";
import { inspectTarball, sha512Hex, sriSha512, tarballFilePath } from "./tarball.js";

const REQUIRED = ["name", "version", "description", "author", "license", "keywords", "readme", "agent", "dist"];
const TOP_LEVEL = new Set([...REQUIRED, "manifest"]);
const KEYWORD = /^[a-z0-9][a-z0-9-]{0,31}$/;
const SRI = /^sha512-[A-Za-z0-9+/]+={0,2}$/;
const B64 = /^[A-Za-z0-9+/]+={0,2}$/;

export function jsonEqual(a, b) {
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") {
    if (typeof a === "number" || typeof b === "number") return Object.is(a, b);
    return a === b;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!jsonEqual(a[i], b[i])) return false;
    }
    return true;
  }
  if (!isPlainObject(a) || !isPlainObject(b)) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  for (const key of keys) {
    if (!Object.hasOwn(b, key) || !jsonEqual(a[key], b[key])) return false;
  }
  return true;
}

function isPlainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function uniqueViolation(err) {
  return err && err.code === "ERR_SQLITE_ERROR" && err.errcode === 2067;
}

function emptyInternal() {
  const err = new RegistryError(500, "internal error");
  err.empty = true;
  return err;
}

function nextTimestamp(db) {
  const stamp = new Date().toISOString();
  const row = db.prepare(
    `SELECT MAX(ts) AS ts FROM (
       SELECT created_at AS ts FROM versions
       UNION ALL SELECT created_at FROM packages
       UNION ALL SELECT updated_at FROM packages
     )`,
  ).get();
  if (row && typeof row.ts === "string" && row.ts >= stamp) {
    return new Date(Date.parse(row.ts) + 1).toISOString();
  }
  return stamp;
}

function decodeUtf8(bytes) {
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

function assertText(field, value, agent) {
  if (typeof value !== "string") throw new RegistryError(400, `invalid field ${field}`);
  if (value.length > LIMITS.textMax || (agent && value.length < 1)) {
    throw new RegistryError(400, `invalid field ${field}`);
  }
  for (let i = 0; i < value.length; i += 1) {
    if (value.charCodeAt(i) < 0x20) throw new RegistryError(400, `invalid field ${field}`);
  }
}

function versionDocument(pkg, row) {
  const doc = {
    name: pkg.name,
    version: row.version,
    description: row.description,
    author: row.author,
    license: row.license,
    keywords: JSON.parse(row.keywords),
    readme: row.readme,
    agent: Number(pkg.agent) === 1,
  };
  if (doc.agent) doc.manifest = JSON.parse(row.manifest);
  doc.created = row.created_at;
  doc.dist = {
    integrity: row.integrity,
    tarball: `/v1/packages/${encodePackageName(pkg.name)}/-/${encodeURIComponent(tarballFilename(pkg.name, row.version))}`,
  };
  return doc;
}

function lstatOrNull(file) {
  try {
    return lstatSync(file);
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw err;
  }
}

function writeTarball(dataDir, hex, gzipBytes) {
  const finalPath = tarballFilePath(dataDir, hex);
  const replaceLink = () => {
    const current = lstatOrNull(finalPath);
    if (current?.isFile()) return true;
    if (current?.isSymbolicLink()) {
      unlinkSync(finalPath);
      return false;
    }
    if (current) throw new RegistryError(500, "internal error");
    return false;
  };
  if (replaceLink()) return;
  const partial = `${finalPath}.${randomBytes(8).toString("hex")}.partial`;
  const fd = openSync(partial, "wx", 0o600);
  try {
    writeSync(fd, gzipBytes);
  } finally {
    closeSync(fd);
  }
  if (replaceLink()) {
    rmSync(partial, { force: true });
    return;
  }
  try {
    renameSync(partial, finalPath);
  } catch (err) {
    rmSync(partial, { force: true });
    if (!lstatOrNull(finalPath)?.isFile()) throw err;
  }
}

export function publishPackage(db, dataDir, user, urlName, body) {
  if (!isPlainObject(body)) throw new RegistryError(400, "invalid json");
  for (const key of Object.keys(body)) {
    if (!TOP_LEVEL.has(key)) throw new RegistryError(400, `unknown field ${key}`);
  }
  for (const key of REQUIRED) {
    if (!Object.hasOwn(body, key)) throw new RegistryError(400, `missing field ${key}`);
  }
  if (!isPlainObject(body.dist)) throw new RegistryError(400, "invalid field dist");
  for (const key of Object.keys(body.dist)) {
    if (key !== "integrity" && key !== "tarball") {
      throw new RegistryError(400, `unknown field dist.${key}`);
    }
  }
  if (!Object.hasOwn(body.dist, "integrity")) throw new RegistryError(400, "missing field dist.integrity");
  if (!Object.hasOwn(body.dist, "tarball")) throw new RegistryError(400, "missing field dist.tarball");
  if (typeof body.agent !== "boolean") throw new RegistryError(400, "invalid field agent");
  if (body.agent && !Object.hasOwn(body, "manifest")) throw new RegistryError(400, "missing field manifest");
  if (!body.agent && Object.hasOwn(body, "manifest")) throw new RegistryError(400, "manifest not allowed");
  if (body.agent && !isPlainObject(body.manifest)) throw new RegistryError(400, "invalid field manifest");
  if (body.agent) {
    if (!isAgentName(body.name)) throw new RegistryError(400, "invalid name");
  } else if (!isLibraryName(body.name)) {
    throw new RegistryError(400, "invalid name");
  }
  if (body.name !== urlName) throw new RegistryError(400, "name mismatch");
  if (!isSemver(body.version)) throw new RegistryError(400, "invalid version");
  assertText("description", body.description, body.agent);
  assertText("author", body.author, body.agent);
  assertText("license", body.license, body.agent);
  if (!Array.isArray(body.keywords) || body.keywords.length > LIMITS.keywordMax) {
    throw new RegistryError(400, "invalid field keywords");
  }
  const seenKeywords = new Set();
  for (const keyword of body.keywords) {
    if (typeof keyword !== "string" || !KEYWORD.test(keyword) || seenKeywords.has(keyword)) {
      throw new RegistryError(400, "invalid field keywords");
    }
    seenKeywords.add(keyword);
  }
  if (typeof body.readme !== "string" || Buffer.byteLength(body.readme) > LIMITS.readmeBytes) {
    throw new RegistryError(400, "invalid field readme");
  }
  if (typeof body.dist.integrity !== "string" || !SRI.test(body.dist.integrity)) {
    throw new RegistryError(400, "invalid integrity");
  }
  const claimed = Buffer.from(body.dist.integrity.slice("sha512-".length), "base64");
  if (claimed.length !== 64) throw new RegistryError(400, "invalid integrity");
  if (typeof body.dist.tarball !== "string"
    || !B64.test(body.dist.tarball)
    || body.dist.tarball.length % 4 !== 0) {
    throw new RegistryError(400, "invalid tarball");
  }
  const gzipBytes = Buffer.from(body.dist.tarball, "base64");
  if (gzipBytes.length > LIMITS.gzipBytes) throw new RegistryError(413, "tarball too large");
  const actual = sriSha512(gzipBytes);
  const left = Buffer.from(actual, "utf8");
  const right = Buffer.from(body.dist.integrity, "utf8");
  if (left.length !== right.length || !timingSafeEqual(left, right)) {
    throw new RegistryError(400, "integrity mismatch");
  }
  const inspected = inspectTarball(gzipBytes);
  const manifestBuf = inspected["manifest.json"];
  const packageBuf = inspected["package.json"];
  const readmeBuf = inspected["README.md"];
  if (manifestBuf === null && packageBuf === null) {
    throw new RegistryError(400, "missing package identity");
  }
  const archiveAgent = manifestBuf !== null;
  if (archiveAgent !== body.agent) throw new RegistryError(400, "agent flag mismatch");
  let parsedManifest = null;
  if (archiveAgent) {
    let manifest;
    try {
      manifest = JSON.parse(decodeUtf8(manifestBuf));
    } catch {
      throw new RegistryError(400, "invalid tarball");
    }
    if (!isPlainObject(manifest)) throw new RegistryError(400, "invalid tarball");
    parsedManifest = manifest;
    if (!isAgentName(manifest.name)) throw new RegistryError(400, "invalid name");
    if (manifest.name !== body.name) throw new RegistryError(400, "name mismatch");
    if (!isSemver(manifest.version)) throw new RegistryError(400, "invalid version");
    if (manifest.version !== body.version) throw new RegistryError(400, "version mismatch");
    if (!jsonEqual(body.manifest, manifest)) throw new RegistryError(400, "manifest mismatch");
    if (packageBuf !== null) {
      let pkg;
      try {
        pkg = JSON.parse(decodeUtf8(packageBuf));
      } catch {
        throw new RegistryError(400, "package.json does not match manifest");
      }
      if (!isPlainObject(pkg) || pkg.name !== manifest.name || pkg.version !== manifest.version) {
        throw new RegistryError(400, "package.json does not match manifest");
      }
    }
  } else {
    let pkg;
    try {
      pkg = JSON.parse(decodeUtf8(packageBuf));
    } catch {
      throw new RegistryError(400, "invalid tarball");
    }
    if (!isPlainObject(pkg)) throw new RegistryError(400, "invalid tarball");
    if (!isLibraryName(pkg.name)) throw new RegistryError(400, "invalid name");
    if (pkg.name !== body.name) throw new RegistryError(400, "name mismatch");
    if (!isSemver(pkg.version)) throw new RegistryError(400, "invalid version");
    if (pkg.version !== body.version) throw new RegistryError(400, "version mismatch");
  }
  if (readmeBuf !== null) {
    let text;
    try {
      text = decodeUtf8(readmeBuf);
    } catch {
      throw new RegistryError(400, "invalid tarball");
    }
    if (text !== body.readme) throw new RegistryError(400, "readme mismatch");
  } else if (body.readme !== "") {
    throw new RegistryError(400, "readme mismatch");
  }
  const hex = sha512Hex(gzipBytes);
  db.exec("BEGIN IMMEDIATE");
  let now;
  try {
    now = nextTimestamp(db);
    const pkgRow = db.prepare(
      "SELECT id, owner_id, agent FROM packages WHERE name = ?",
    ).get(body.name);
    if (pkgRow && Number(pkgRow.owner_id) !== Number(user.id)) {
      throw new RegistryError(403, "not the owner");
    }
    if (pkgRow) {
      const existing = db.prepare(
        "SELECT id FROM versions WHERE package_id = ? AND version = ?",
      ).get(pkgRow.id, body.version);
      if (existing) throw new RegistryError(409, "version exists");
      if (Number(pkgRow.agent) !== (body.agent ? 1 : 0)) {
        throw new RegistryError(409, "package kind mismatch");
      }
    }
    writeTarball(dataDir, hex, gzipBytes);
    let packageId;
    if (!pkgRow) {
      const info = db.prepare(
        "INSERT INTO packages (name, owner_id, agent, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
      ).run(body.name, user.id, body.agent ? 1 : 0, now, now);
      packageId = Number(info.lastInsertRowid);
    } else {
      packageId = Number(pkgRow.id);
    }
    db.prepare(
      `INSERT INTO versions (
        package_id, version, description, author, license, keywords, readme, manifest,
        integrity, sha512_hex, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      packageId,
      body.version,
      body.description,
      body.author,
      body.license,
      JSON.stringify(body.keywords),
      body.readme,
      body.agent ? JSON.stringify(parsedManifest) : null,
      actual,
      hex,
      now,
    );
    db.prepare("UPDATE packages SET updated_at = ? WHERE id = ?").run(now, packageId);
    db.exec("COMMIT");
  } catch (err) {
    try { db.exec("ROLLBACK"); } catch { /* the transaction is already closed */ }
    if (uniqueViolation(err)) throw new RegistryError(409, "version exists");
    throw err;
  }
  return versionDocument(
    { name: body.name, agent: body.agent ? 1 : 0 },
    {
      version: body.version,
      description: body.description,
      author: body.author,
      license: body.license,
      keywords: JSON.stringify(body.keywords),
      readme: body.readme,
      manifest: body.agent ? JSON.stringify(parsedManifest) : null,
      integrity: actual,
      created_at: now,
    },
  );
}

export function searchPackages(db, q) {
  if (typeof q !== "string" || q.length > LIMITS.queryMax) {
    throw new RegistryError(400, "invalid query");
  }
  const needle = q.toLowerCase();
  const packages = db.prepare(
    "SELECT id, name, updated_at FROM packages ORDER BY updated_at DESC, name ASC",
  ).all();
  const out = [];
  for (const pkg of packages) {
    const versions = db.prepare(
      "SELECT version, description, keywords, created_at FROM versions WHERE package_id = ?",
    ).all(pkg.id);
    const latest = chooseLatest(versions);
    if (!latest) continue;
    const keywords = JSON.parse(latest.keywords);
    const fields = [pkg.name, latest.description, ...keywords];
    const match = fields.some((field) => String(field).toLowerCase().includes(needle));
    if (!match) continue;
    out.push({
      name: pkg.name,
      description: latest.description,
      version: latest.version,
      keywords,
      updated: pkg.updated_at,
    });
    if (out.length === LIMITS.searchMax) break;
  }
  return { packages: out };
}

export function getPackageDocument(db, name) {
  const pkg = db.prepare("SELECT id, name, agent FROM packages WHERE name = ?").get(name);
  if (!pkg) return null;
  const rows = db.prepare(
    `SELECT version, description, author, license, keywords, readme, manifest, integrity, created_at
     FROM versions WHERE package_id = ?`,
  ).all(pkg.id);
  const latest = chooseLatest(rows);
  if (!latest) return null;
  return {
    name: pkg.name,
    latest: latest.version,
    versions: sortVersionsNewestFirst(rows).map((row) => row.version),
    document: versionDocument(pkg, latest),
  };
}

export function getVersionDocument(db, name, version) {
  if (version !== "latest" && !isSemver(version)) {
    throw new RegistryError(400, "invalid version");
  }
  const pkg = db.prepare("SELECT id, name, agent FROM packages WHERE name = ?").get(name);
  if (!pkg) return null;
  const rows = db.prepare(
    `SELECT version, description, author, license, keywords, readme, manifest, integrity, created_at
     FROM versions WHERE package_id = ?`,
  ).all(pkg.id);
  const row = version === "latest"
    ? chooseLatest(rows)
    : rows.find((item) => item.version === version);
  if (!row) return null;
  return versionDocument(pkg, row);
}

export function readPublishedTarball(db, dataDir, name, filename) {
  if (typeof filename !== "string"
    || /%2f/i.test(filename)
    || filename.includes("/")
    || filename.includes("\\")
    || filename.includes("..")) {
    throw new RegistryError(400, "invalid tarball name");
  }
  const slash = name.indexOf("/");
  const base = slash === -1 ? name : name.slice(slash + 1);
  const prefix = `${base}-`;
  if (!filename.startsWith(prefix) || !filename.endsWith(".tgz")) {
    throw new RegistryError(400, "invalid tarball name");
  }
  const version = filename.slice(prefix.length, -".tgz".length);
  if (!isSemver(version) || tarballFilename(name, version) !== filename) {
    throw new RegistryError(400, "invalid tarball name");
  }
  const pkg = db.prepare("SELECT id FROM packages WHERE name = ?").get(name);
  const row = pkg
    ? db.prepare("SELECT sha512_hex FROM versions WHERE package_id = ? AND version = ?").get(pkg.id, version)
    : undefined;
  if (!row) throw new RegistryError(404, "tarball not found");
  let bytes;
  try {
    bytes = readFileSync(tarballFilePath(dataDir, row.sha512_hex));
  } catch {
    throw emptyInternal();
  }
  const actual = Buffer.from(sha512Hex(bytes), "utf8");
  const expected = Buffer.from(row.sha512_hex, "utf8");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    throw emptyInternal();
  }
  return bytes;
}

export function readPackagePage(db, name, version) {
  try {
    if (version !== undefined && version !== "latest" && !isSemver(version)) {
      return { status: 400, error: "invalid version" };
    }
    const pkg = getPackageDocument(db, name);
    if (!pkg) return { status: 404, error: "package not found" };
    if (version === undefined || version === "latest") {
      return { status: 200, doc: pkg.document, versions: pkg.versions };
    }
    const doc = getVersionDocument(db, name, version);
    if (!doc) return { status: 404, error: "version not found" };
    return { status: 200, doc, versions: pkg.versions };
  } catch (err) {
    if (err instanceof RegistryError) return { status: err.status, error: err.message };
    throw err;
  }
}

function stringField(pkg, key) {
  if (!Object.hasOwn(pkg, key)) return "";
  if (typeof pkg[key] !== "string") throw new RegistryError(400, `invalid field ${key}`);
  return pkg[key];
}

function authorField(pkg) {
  if (!Object.hasOwn(pkg, "author")) return "";
  if (typeof pkg.author === "string") return pkg.author;
  if (isPlainObject(pkg.author) && typeof pkg.author.name === "string") return pkg.author.name;
  throw new RegistryError(400, "invalid field author");
}

function keywordField(pkg, agentDefault) {
  if (!Object.hasOwn(pkg, "keywords")) return agentDefault ? ["agent"] : [];
  if (!Array.isArray(pkg.keywords) || pkg.keywords.some((item) => typeof item !== "string")) {
    throw new RegistryError(400, "invalid field keywords");
  }
  return pkg.keywords;
}

function buildPublishBody(inspected, gzipBytes) {
  const manifestBuf = inspected["manifest.json"];
  const packageBuf = inspected["package.json"];
  const readmeBuf = inspected["README.md"];
  const readme = readmeBuf === null ? "" : decodeUtf8(readmeBuf);
  const integrity = sriSha512(gzipBytes);
  const tarball = gzipBytes.toString("base64");
  if (manifestBuf !== null) {
    let manifest;
    try {
      manifest = JSON.parse(decodeUtf8(manifestBuf));
    } catch {
      throw new RegistryError(400, "invalid tarball");
    }
    if (!isPlainObject(manifest)) throw new RegistryError(400, "invalid tarball");
    let keywords = ["agent"];
    if (packageBuf !== null) {
      let pkg;
      try {
        pkg = JSON.parse(decodeUtf8(packageBuf));
      } catch {
        throw new RegistryError(400, "invalid tarball");
      }
      if (!isPlainObject(pkg)) throw new RegistryError(400, "invalid tarball");
      keywords = keywordField(pkg, true);
    }
    return {
      name: manifest.name,
      version: manifest.version,
      description: manifest.description,
      author: manifest.author,
      license: manifest.license,
      keywords,
      readme,
      agent: true,
      manifest,
      dist: { integrity, tarball },
    };
  }
  if (packageBuf === null) throw new RegistryError(400, "missing package identity");
  let pkg;
  try {
    pkg = JSON.parse(decodeUtf8(packageBuf));
  } catch {
    throw new RegistryError(400, "invalid tarball");
  }
  if (!isPlainObject(pkg)) throw new RegistryError(400, "invalid tarball");
  return {
    name: pkg.name,
    version: pkg.version,
    description: stringField(pkg, "description"),
    author: authorField(pkg),
    license: stringField(pkg, "license"),
    keywords: keywordField(pkg, false),
    readme,
    agent: false,
    dist: { integrity, tarball },
  };
}

export function publishGzip(db, dataDir, token, gzipBytes) {
  try {
    const user = authenticate(db, `Bearer ${token}`);
    const inspected = inspectTarball(gzipBytes);
    const body = buildPublishBody(inspected, gzipBytes);
    const doc = publishPackage(db, dataDir, user, body.name, body);
    return { status: 201, name: doc.name, version: doc.version };
  } catch (err) {
    if (err instanceof RegistryError) return { status: err.status, error: err.message };
    throw err;
  }
}
