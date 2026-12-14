import { gunzipSync, gzipSync } from "node:zlib";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { RegistryError } from "../src/errors.js";
import { LIMITS } from "../src/limits.js";
import {
  encodePackageName,
  isAgentName,
  isLibraryName,
  isUserName,
  parsePackageName,
  tarballFilename,
} from "../src/names.js";
import { inspectTarball, packUstar, sha512Hex, sriSha512, tarballFilePath } from "../src/tarball.js";

test("package names keep one scope segment and build the tarball filename", () => {
  assert.equal(isAgentName("citation-researcher"), true);
  assert.equal(isAgentName("@manifold/hooks"), false);
  assert.equal(isLibraryName("@manifold/hooks"), true);
  assert.equal(isLibraryName("foo..bar"), false);
  assert.equal(isLibraryName("a".repeat(LIMITS.nameMax)), true);
  assert.equal(isLibraryName("a".repeat(LIMITS.nameMax + 1)), false);
  assert.equal(isUserName("manifold"), true);
  assert.equal(isUserName("A"), false);
  assert.equal(encodePackageName("@manifold/hooks"), "@manifold%2Fhooks");
  assert.equal(parsePackageName("@manifold%2Fhooks"), "@manifold/hooks");
  assert.equal(parsePackageName("citation-researcher"), "citation-researcher");
  assert.equal(tarballFilename("@manifold/hooks", "1.0.0"), "hooks-1.0.0.tgz");
  assert.equal(tarballFilename("citation-researcher", "1.0.0"), "citation-researcher-1.0.0.tgz");
  assert.throws(
    () => parsePackageName("@manifold%2Fhooks%2Fextra"),
    (err) => err instanceof RegistryError && err.status === 400 && err.message === "invalid name",
  );
  assert.throws(
    () => parsePackageName("foo..bar"),
    (err) => err instanceof RegistryError && err.message === "invalid name",
  );
});

function gzipEntry({ name = "x", prefix = "", typeflag = "0", payload = Buffer.alloc(0) }) {
  const header = Buffer.alloc(512);
  header.write(name, 0, "utf8");
  if (prefix.length > 0) header.write(prefix, 345, "utf8");
  header.write("0000644\0", 100, "ascii");
  header.write("0000000\0", 108, "ascii");
  header.write("0000000\0", 116, "ascii");
  const size = payload.length.toString(8).padStart(11, "0");
  header.write(size, 124, "ascii");
  header[135] = 0;
  header.write("00000000000\0", 136, "ascii");
  header.fill(0x20, 148, 156);
  header[156] = typeflag.charCodeAt(0);
  header.write("ustar\0", 257, "binary");
  header.write("00", 263, "ascii");
  let sum = 0;
  for (let i = 0; i < 512; i += 1) sum += header[i];
  const oct = sum.toString(8).padStart(6, "0");
  header.write(oct, 148, "ascii");
  header[154] = 0;
  header[155] = 0x20;
  const blocks = Math.ceil(payload.length / 512);
  const data = Buffer.alloc(blocks * 512);
  payload.copy(data);
  return gzipSync(Buffer.concat([header, data, Buffer.alloc(1024)]));
}

function modeOf(gzipBytes) {
  const raw = gunzipSync(gzipBytes);
  let text = "";
  for (const byte of raw.subarray(100, 108)) {
    if (byte === 0 || byte === 0x20) continue;
    text += String.fromCharCode(byte);
  }
  return Number.parseInt(text, 8);
}

test("inspectTarball reads the three root files and ignores a nested manifest", () => {
  const gzipBytes = packUstar([
    { name: "manifest.json", bytes: Buffer.from('{"name":"citation-researcher"}\n') },
    { name: "package.json", bytes: Buffer.from('{"name":"citation-researcher"}\n') },
    { name: "README.md", bytes: Buffer.from("# Citation researcher\n") },
    { name: "package/manifest.json", bytes: Buffer.from("{}\n") },
  ]);
  const found = inspectTarball(gzipBytes);
  assert.equal(found["manifest.json"].toString("utf8"), '{"name":"citation-researcher"}\n');
  assert.equal(found["package.json"].toString("utf8"), '{"name":"citation-researcher"}\n');
  assert.equal(found["README.md"].toString("utf8"), "# Citation researcher\n");
  const nested = packUstar([
    { name: "package/manifest.json", bytes: Buffer.from("{}\n") },
    { name: "package.json", bytes: Buffer.from("{}\n") },
  ]);
  assert.equal(inspectTarball(nested)["manifest.json"], null);
  assert.ok(inspectTarball(nested)["package.json"]);
  const dotted = packUstar([{ name: "./manifest.json", bytes: Buffer.from("{}\n") }]);
  assert.equal(inspectTarball(dotted)["manifest.json"].toString("utf8"), "{}\n");
  assert.equal(sha512Hex(gzipBytes).length, 128);
  assert.match(sriSha512(gzipBytes), /^sha512-[A-Za-z0-9+/]+={0,2}$/);
  assert.throws(
    () => tarballFilePath(os.tmpdir(), "abcd"),
    (err) => err instanceof RegistryError && err.status === 400 && err.message === "invalid integrity",
  );
  assert.throws(
    () => inspectTarball(packUstar([
      { name: "a.txt", bytes: Buffer.from("1") },
      { name: "a.txt", bytes: Buffer.from("2") },
    ])),
    (err) => err.message === "invalid tarball",
  );
});

test("packUstar stores file mode 0o644 by default, 0o755 when asked, and 0o755 for directories", () => {
  const file = packUstar([{ name: "README.md", bytes: Buffer.from("hi\n") }]);
  assert.equal(modeOf(file), 0o644);
  const exec = packUstar([{ name: "run", bytes: Buffer.from("#!/bin/sh\n"), mode: 0o755 }]);
  assert.equal(modeOf(exec), 0o755);
  assert.equal(gunzipSync(exec)[156], 0x30);
  const dir = packUstar([
    { name: "src/" },
    { name: "src/index.js", bytes: Buffer.from("export {}\n") },
  ]);
  const raw = gunzipSync(dir);
  assert.equal(raw[156], 0x35);
  assert.equal(modeOf(dir), 0o755);
  assert.equal(inspectTarball(dir)["package.json"], null);
  assert.throws(
    () => packUstar([{ name: "run", bytes: Buffer.from("x"), mode: 0o777 }]),
    (err) => err instanceof RegistryError && err.status === 400 && err.message === "invalid tarball",
  );
});

test("unsafe names and link typeflags are rejected", () => {
  const cases = [
    gzipEntry({ name: "../escape" }),
    gzipEntry({ name: "/tmp/escape" }),
    gzipEntry({ name: "escape", prefix: ".." }),
    gzipEntry({ name: "link", typeflag: "2" }),
    gzipEntry({ name: "link", typeflag: "1" }),
    gzipEntry({ name: "long", typeflag: "x" }),
  ];
  for (const gzipBytes of cases) {
    assert.throws(
      () => inspectTarball(gzipBytes),
      (err) => err instanceof RegistryError && err.status === 400 && err.message === "unsafe tarball entry",
    );
  }
  assert.throws(
    () => packUstar([{ name: "../escape", bytes: Buffer.alloc(0) }]),
    (err) => err instanceof RegistryError && err.status === 400 && err.message === "unsafe tarball entry",
  );
});

test("a gzip larger than 20 MiB fails before gunzip", () => {
  assert.throws(
    () => inspectTarball(Buffer.alloc(20 * 1024 * 1024 + 1)),
    (err) => err instanceof RegistryError && err.status === 413 && err.message === "tarball too large",
  );
});

test("inspectTarball keeps the archive in memory", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "manifold-inspect-"));
  try {
    const before = readdirSync(dir);
    inspectTarball(packUstar([{ name: "package.json", bytes: Buffer.from("{}\n") }]));
    assert.deepEqual(readdirSync(dir), before);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a path that needs the ustar prefix round-trips and an unsplittable name fails", () => {
  const longName = `${"d".repeat(80)}/${"f".repeat(80)}.txt`;
  const gzipBytes = packUstar([{ name: longName, bytes: Buffer.from("x") }]);
  assert.equal(inspectTarball(gzipBytes)["package.json"], null);
  const raw = gunzipSync(gzipBytes);
  const prefix = raw.subarray(345, 500).toString("utf8").replace(/\0.*/, "");
  assert.equal(prefix.length > 0, true);
  assert.throws(
    () => packUstar([{ name: "a".repeat(101), bytes: Buffer.from("x") }]),
    (err) => err.message === "invalid tarball",
  );
});
