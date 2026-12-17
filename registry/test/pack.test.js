import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";
import assert from "node:assert/strict";
import test from "node:test";
import { checkOutDir, extractTarball, packDirectory } from "../src/pack.js";
import { packUstar } from "../src/tarball.js";

const tempDirs = [];
test.after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), "manifold-pack-"));
  tempDirs.push(dir);
  return dir;
}

function repoRoot() {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (;;) {
    if (existsSync(join(dir, "spec", "schema", "manifest.schema.json"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) throw new Error("repo root not found");
    dir = parent;
  }
}

function fieldString(buf) {
  const nul = buf.indexOf(0);
  return buf.subarray(0, nul === -1 ? buf.length : nul).toString("utf8");
}

function listEntries(gzip) {
  const tar = gunzipSync(gzip);
  const entries = [];
  let offset = 0;
  while (offset + 512 <= tar.length) {
    const block = tar.subarray(offset, offset + 512);
    offset += 512;
    if (block.every((byte) => byte === 0)) break;
    const name = fieldString(block.subarray(0, 100));
    const prefix = fieldString(block.subarray(345, 500));
    const size = Number.parseInt(fieldString(block.subarray(124, 136)).trim() || "0", 8);
    entries.push({
      name: prefix ? `${prefix}/${name}` : name,
      mode: Number.parseInt(fieldString(block.subarray(100, 108)).trim() || "0", 8) & 0o777,
      typeflag: String.fromCharCode(block[156]),
      bytes: Buffer.from(tar.subarray(offset, offset + size))
    });
    offset += Math.ceil(size / 512) * 512;
  }
  return entries;
}

function normalizedNames(entries) {
  return entries.map((entry) => (entry.name.endsWith("/") ? entry.name.slice(0, -1) : entry.name));
}

function entryNamed(entries, name) {
  return entries.find((entry) => entry.name === name || entry.name === `${name}/`);
}

function writeAgent(dir, fields = {}) {
  const manifest = {
    name: "citation-researcher",
    version: "1.0.0",
    description: "Answer a question with citation-backed findings.",
    author: "manifold",
    license: "MIT",
    ...fields.manifest
  };
  writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest));
  if (fields.packageJson !== null) {
    writeFileSync(join(dir, "package.json"), JSON.stringify({
      name: manifest.name,
      version: manifest.version,
      ...(fields.packageJson ?? {})
    }));
  }
}

const SYNTHESIZED = [
  "{",
  '  "name": "citation-researcher",',
  '  "version": "1.0.0",',
  '  "description": "Answer a question with citation-backed findings.",',
  '  "author": "manifold",',
  '  "license": "MIT",',
  '  "type": "module"',
  "}",
  ""
].join("\n");

const HOOKS_PATHS = [
  "README.md",
  "package.json",
  "src",
  "src/check-output.js",
  "src/compact.js",
  "src/constants.js",
  "src/event.js",
  "src/index.js",
  "src/log-tool.js",
  "src/redact-secrets.js",
  "src/redact.js",
  "src/schema.js",
  "test",
  "test/check-output.test.js",
  "test/compact.test.js",
  "test/event.test.js",
  "test/index.test.js",
  "test/log-tool.test.js",
  "test/redact-secrets.test.js"
];

test("an agent with no package.json gains that file only inside the tarball", () => {
  const repo = repoRoot();
  const dir = tempDir();
  cpSync(join(repo, "citation-researcher"), dir, { recursive: true });
  unlinkSync(join(dir, "package.json"));
  chmodSync(join(dir, "fixtures", "fake-model"), 0o755);
  chmodSync(join(dir, "tools", "citations", "run"), 0o755);
  const packed = packDirectory(dir);
  assert.equal(packed.ok, true, packed.message);
  assert.equal(existsSync(join(dir, "package.json")), false);
  const entries = listEntries(packed.gzip);
  assert.equal(entryNamed(entries, "package.json").bytes.toString("utf8"), SYNTHESIZED);
  assert.equal(entryNamed(entries, "fixtures/fake-model").mode, 0o755);
  assert.equal(entryNamed(entries, "tools/citations/run").mode, 0o755);
  const integrity = `sha512-${createHash("sha512").update(packed.gzip).digest("base64")}`;
  assert.equal(packed.document.dist.integrity, integrity);
  assert.equal(packed.document.dist.tarball, packed.gzip.toString("base64"));
  assert.equal(packed.document.keywords.length, 1);
  assert.equal(packed.document.keywords[0], "agent");
});

test("the real citation-researcher directory keeps its package.json bytes", () => {
  const repo = repoRoot();
  const dir = join(repo, "citation-researcher");
  const packed = packDirectory(dir);
  assert.equal(packed.ok, true, packed.message);
  assert.equal(packed.kind, "agent");
  assert.equal(packed.document.agent, true);
  assert.equal(packed.document.description, "Answer a question with citation-backed findings.");
  assert.deepEqual(packed.document.keywords, ["agent"]);
  assert.equal(packed.document.manifest.model.id, "gpt-4o-mini");
  assert.deepEqual(Object.keys(packed.document), [
    "name", "version", "description", "author", "license", "keywords", "readme", "agent", "manifest", "dist"
  ]);
  const entries = listEntries(packed.gzip);
  assert.deepEqual(
    entryNamed(entries, "package.json").bytes,
    readFileSync(join(dir, "package.json"))
  );
  assert.equal(entryNamed(entries, "fixtures/package.json") !== undefined, true);
  assert.equal(packed.document.name, "citation-researcher");
});

test("hooks packs the library tree, including test, with empty author and keywords", () => {
  const dir = join(repoRoot(), "hooks");
  const packed = packDirectory(dir);
  assert.equal(packed.ok, true, packed.message);
  assert.equal(packed.kind, "library");
  assert.equal(packed.document.name, "@manifold/hooks");
  assert.equal(packed.document.version, "1.0.0");
  assert.equal(packed.document.agent, false);
  assert.equal(packed.document.author, "");
  assert.deepEqual(packed.document.keywords, []);
  assert.equal("manifest" in packed.document, false);
  assert.equal(packed.document.readme, readFileSync(join(dir, "README.md"), "utf8"));
  const entries = listEntries(packed.gzip);
  assert.deepEqual(normalizedNames(entries), HOOKS_PATHS);
  assert.equal(entryNamed(entries, "manifest.json"), undefined);
  for (const entry of entries) {
    const name = entry.name.endsWith("/") ? entry.name.slice(0, -1) : entry.name;
    if (name === "src" || name === "test") {
      assert.equal(entry.mode, 0o755, name);
      assert.equal(entry.typeflag, "5", name);
    } else {
      assert.equal(entry.mode, 0o644, name);
    }
  }
});

test("pack refusals", () => {
  const disagree = tempDir();
  writeAgent(disagree, { packageJson: { version: "9.9.9" } });
  const disagreed = packDirectory(disagree);
  assert.equal(disagreed.ok, false);
  assert.equal(disagreed.code, 3);
  assert.equal(disagreed.message, "package.json version disagrees with manifest");

  const missingAuthor = tempDir();
  writeAgent(missingAuthor, { manifest: { author: "" }, packageJson: null });
  assert.equal(packDirectory(missingAuthor).message, "manifest author is required");

  const linked = tempDir();
  writeFileSync(join(linked, "manifest.json"), "{}");
  symlinkSync("manifest.json", join(linked, "link"));
  const linkResult = packDirectory(linked);
  assert.equal(linkResult.code, 3);
  assert.equal(linkResult.message, "symlink: link");

  const skipped = tempDir();
  writeFileSync(join(skipped, "package.json"), JSON.stringify({
    name: "sample-lib",
    version: "1.0.0",
    description: "Sample",
    license: "MIT"
  }));
  mkdirSync(join(skipped, "node_modules"));
  writeFileSync(join(skipped, "node_modules", "left.js"), "nope");
  mkdirSync(join(skipped, ".git"));
  writeFileSync(join(skipped, ".git", "config"), "nope");
  writeFileSync(join(skipped, ".hidden"), "keep");
  const skipResult = packDirectory(skipped);
  assert.equal(skipResult.ok, true, skipResult.message);
  const names = normalizedNames(listEntries(skipResult.gzip));
  assert.equal(names.includes("node_modules"), false);
  assert.equal(names.includes("node_modules/left.js"), false);
  assert.equal(names.includes(".git"), false);
  assert.equal(names.includes(".git/config"), false);
  assert.equal(names.includes(".hidden"), true);

  const pipeDir = tempDir();
  writeFileSync(join(pipeDir, "package.json"), JSON.stringify({ name: "sample-lib", version: "1.0.0" }));
  execFileSync("mkfifo", [join(pipeDir, "pipe")]);
  assert.equal(packDirectory(pipeDir).message, "unsupported entry: pipe");

  const empty = tempDir();
  writeFileSync(join(empty, "README.md"), "hi\n");
  assert.equal(packDirectory(empty).message, "missing manifest.json or package.json");

  const badJson = tempDir();
  writeFileSync(join(badJson, "package.json"), "{");
  assert.equal(packDirectory(badJson).message, "invalid JSON: package.json");
  assert.equal(packDirectory(badJson).code, 2);

  const badReadme = tempDir();
  writeFileSync(join(badReadme, "package.json"), JSON.stringify({ name: "sample-lib", version: "1.0.0" }));
  writeFileSync(join(badReadme, "README.md"), Buffer.from([0xff, 0xfe]));
  assert.equal(packDirectory(badReadme).message, "README.md is not utf-8");

  const controls = tempDir();
  writeFileSync(join(controls, "package.json"), JSON.stringify({
    name: "sample-lib",
    version: "1.0.0",
    description: "hello\n",
    license: "MIT"
  }));
  assert.equal(packDirectory(controls).message, "package.json description");

  const authorObj = tempDir();
  writeFileSync(join(authorObj, "package.json"), JSON.stringify({
    name: "sample-lib",
    version: "1.0.0",
    author: { name: "Ada" }
  }));
  const authored = packDirectory(authorObj);
  assert.equal(authored.ok, true, authored.message);
  assert.equal(authored.document.author, "Ada");
  assert.equal(authored.document.description, "");
  assert.deepEqual(authored.document.keywords, []);

  const longDir = tempDir();
  writeFileSync(join(longDir, "package.json"), JSON.stringify({ name: "sample-lib", version: "1.0.0" }));
  const longName = "a".repeat(101);
  writeFileSync(join(longDir, longName), "x");
  assert.equal(packDirectory(longDir).message, `path too long: ${longName}`);

  const bare = tempDir();
  writeAgent(bare, { packageJson: null });
  const barePacked = packDirectory(bare);
  assert.equal(barePacked.ok, true, barePacked.message);
  assert.equal(barePacked.document.readme, "");
  assert.equal(existsSync(join(bare, "package.json")), false);
});

function writeOctal(block, offset, length, value) {
  const text = value.toString(8).padStart(length - 1, "0");
  block.write(text, offset, length - 1, "binary");
  block[offset + length - 1] = 0;
}

function headerSum(block) {
  let sum = 0;
  for (let index = 0; index < 512; index += 1) sum += index >= 148 && index < 156 ? 0x20 : block[index];
  return sum;
}

function tarHeader({ name, size, typeflag, mode }) {
  const block = Buffer.alloc(512);
  Buffer.from(name).copy(block, 0);
  writeOctal(block, 100, 8, mode);
  writeOctal(block, 108, 8, 0);
  writeOctal(block, 116, 8, 0);
  writeOctal(block, 124, 12, size);
  writeOctal(block, 136, 12, 0);
  block.fill(0x20, 148, 156);
  block[156] = typeflag;
  block.write("ustar\0", 257, "binary");
  block.write("00", 263, "binary");
  const sum = headerSum(block);
  block.write(sum.toString(8).padStart(6, "0"), 148, "binary");
  block[154] = 0;
  block[155] = 0x20;
  return block;
}

function gzipEntries(entries) {
  const parts = [];
  for (const entry of entries) {
    const payload = entry.bytes ?? Buffer.alloc(0);
    const size = entry.typeflag === 0x35 ? 0 : payload.length;
    parts.push(tarHeader({
      name: entry.name,
      size,
      typeflag: entry.typeflag,
      mode: entry.mode ?? 0o644
    }));
    if (size > 0) {
      parts.push(payload);
      const pad = (512 - (size % 512)) % 512;
      if (pad) parts.push(Buffer.alloc(pad));
    }
  }
  parts.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(parts), { level: 9, mtime: 0 });
}

test("extract refuses escapes before creating --out", () => {
  const parent = tempDir();
  for (const name of ["../escape", "foo/../../escape", "/tmp/escape", "foo//bar"]) {
    const gzip = gzipEntries([{ name, typeflag: 0x30, bytes: Buffer.from("x") }]);
    const out = join(parent, `out-${Buffer.from(name).toString("hex").slice(0, 8)}`);
    const result = extractTarball(gzip, out);
    assert.equal(result.ok, false);
    assert.equal(result.code, 3);
    assert.equal(result.message, `path escapes --out: ${name}`);
    assert.equal(existsSync(out), false);
  }
  assert.equal(existsSync(join(parent, "escape")), false);
  const empty = join(parent, "empty");
  mkdirSync(empty);
  const again = extractTarball(
    gzipEntries([{ name: "../escape", typeflag: 0x30, bytes: Buffer.alloc(0) }]),
    empty
  );
  assert.equal(again.message, "path escapes --out: ../escape");
  assert.deepEqual(readdirSync(empty), []);
});

test("extract refuses link and pax entries and a bad out directory", () => {
  const parent = tempDir();
  const link = extractTarball(
    gzipEntries([{ name: "link", typeflag: 0x32, mode: 0o777, bytes: Buffer.alloc(0) }]),
    join(parent, "link-out")
  );
  assert.equal(link.message, "link entry: link");
  assert.equal(existsSync(join(parent, "link-out")), false);
  const pax = extractTarball(
    gzipEntries([{ name: "pax", typeflag: 0x78, bytes: Buffer.from("x") }]),
    join(parent, "pax-out")
  );
  assert.equal(pax.message, "unsupported entry: pax");
  assert.equal(extractTarball(Buffer.from("hello"), join(parent, "ng")).message, "not a gzip tarball");
  const fileOut = join(parent, "afile");
  writeFileSync(fileOut, "x");
  assert.equal(extractTarball(Buffer.from("hello"), fileOut).message, "out is not a directory");
  const target = join(parent, "target");
  mkdirSync(target);
  const linkOut = join(parent, "symlink-out");
  symlinkSync(target, linkOut);
  assert.equal(extractTarball(Buffer.from("hello"), linkOut).message, "out is a symlink");
  writeFileSync(join(target, "x"), "x");
  assert.equal(checkOutDir(target).message, "out is not empty");
});

test("extract refuses a file that is also a parent and leaves --out missing", () => {
  const gzip = packUstar([
    { name: "foo", bytes: Buffer.from("a") },
    { name: "foo/bar", bytes: Buffer.from("b") },
  ]);
  const out = join(tempDir(), "out");
  const result = extractTarball(gzip, out);
  assert.equal(result.ok, false);
  assert.equal(result.code, 3);
  assert.equal(result.message, "unsupported entry: foo/bar");
  assert.equal(existsSync(out), false);
});

test("extract accepts a gzip under 20 MiB whose tar exceeds 20 MiB", () => {
  const uncompressed = 30 * 1024 * 1024;
  const zeros = Buffer.alloc(uncompressed);
  const pkg = Buffer.from(`${JSON.stringify({ name: "wide-lib", version: "1.0.0" })}\n`);
  const gzip = packUstar([
    { name: "package.json", bytes: pkg },
    { name: "zeros.bin", bytes: zeros }
  ]);
  assert.ok(gzip.length < 1024 * 1024, `compressed ${gzip.length}`);
  assert.ok(gzip.length < 20 * 1024 * 1024);
  const out = join(tempDir(), "out");
  const extracted = extractTarball(gzip, out);
  assert.equal(extracted.ok, true, extracted.message);
  assert.equal(readFileSync(join(out, "package.json")).equals(pkg), true);
  const written = readFileSync(join(out, "zeros.bin"));
  assert.equal(written.length, uncompressed);
  assert.equal(written.equals(zeros), true);
  const rejected = extractTarball(Buffer.alloc(20 * 1024 * 1024 + 1), join(tempDir(), "big"));
  assert.equal(rejected.ok, false);
  assert.equal(rejected.code, 3);
  assert.equal(rejected.message, "tarball exceeds 20 MiB");
});

test("extract rejects a bad checksum and a gzip larger than 20 MiB", () => {
  const parent = tempDir();
  const good = gzipEntries([{ name: "README.md", typeflag: 0x30, bytes: Buffer.from("hi\n") }]);
  const raw = gunzipSync(good);
  raw[0] ^= 0xff;
  const bad = gzipSync(raw);
  const out = join(parent, "bad");
  assert.equal(extractTarball(bad, out).message, "bad tar checksum");
  assert.equal(existsSync(out), false);
  assert.equal(
    extractTarball(Buffer.alloc(20 * 1024 * 1024 + 1), join(parent, "big")).message,
    "tarball exceeds 20 MiB"
  );
});

test("round trip keeps file bytes and owner-execute", () => {
  const dir = tempDir();
  writeFileSync(join(dir, "package.json"), JSON.stringify({
    name: "sample-lib",
    version: "1.0.0",
    description: "Sample",
    license: "MIT"
  }));
  mkdirSync(join(dir, "bin"));
  writeFileSync(join(dir, "bin", "run"), "#!/bin/sh\n");
  chmodSync(join(dir, "bin", "run"), 0o755);
  const packed = packDirectory(dir);
  assert.equal(packed.ok, true, packed.message);
  const out = join(dir, "out");
  const extracted = extractTarball(packed.gzip, out);
  assert.equal(extracted.ok, true, extracted.message);
  assert.equal(readFileSync(join(out, "bin", "run"), "utf8"), "#!/bin/sh\n");
  assert.equal(lstatSync(join(out, "bin", "run")).mode & 0o777, 0o755);
  assert.equal(lstatSync(join(out, "package.json")).mode & 0o777, 0o644);
});
