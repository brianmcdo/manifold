import { createHash } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import path from "node:path";
import { RegistryError } from "./errors.js";
import { LIMITS } from "./limits.js";

const BLOCK = 512;
const NAME_LEN = 100;
const PREFIX_LEN = 155;

export function sriSha512(bytes) {
  return `sha512-${createHash("sha512").update(bytes).digest("base64")}`;
}

export function sha512Hex(bytes) {
  return createHash("sha512").update(bytes).digest("hex");
}

export function tarballFilePath(dataDir, sha512HexValue) {
  if (typeof sha512HexValue !== "string" || /^[0-9a-f]{128}$/.test(sha512HexValue) === false) {
    throw new RegistryError(400, "invalid integrity");
  }
  return path.join(dataDir, "tarballs", `${sha512HexValue}.tgz`);
}

function checksum(header) {
  let sum = 0;
  for (let i = 0; i < BLOCK; i += 1) {
    sum += i >= 148 && i < 156 ? 0x20 : header[i];
  }
  return sum;
}

function parseOctal(field) {
  let text = "";
  for (const byte of field) {
    if (byte === 0 || byte === 0x20) continue;
    if (byte < 0x30 || byte > 0x37) return null;
    text += String.fromCharCode(byte);
  }
  if (text.length === 0) return 0;
  return Number.parseInt(text, 8);
}

function readField(field) {
  let end = field.indexOf(0);
  if (end === -1) end = field.length;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(field.subarray(0, end));
  } catch {
    return null;
  }
}

function writeOctal(buf, offset, length, value) {
  const digits = length - 1;
  const text = value.toString(8).padStart(digits, "0");
  if (text.length > digits) throw new RegistryError(400, "invalid tarball");
  buf.write(text, offset, "ascii");
  buf[offset + digits] = 0;
}

function buildHeader({ name, prefix, mode, size, typeflag }) {
  const buf = Buffer.alloc(BLOCK);
  buf.write(name, 0, "utf8");
  if (prefix.length > 0) buf.write(prefix, 345, "utf8");
  writeOctal(buf, 100, 8, mode);
  writeOctal(buf, 108, 8, 0);
  writeOctal(buf, 116, 8, 0);
  writeOctal(buf, 124, 12, size);
  writeOctal(buf, 136, 12, 0);
  buf.fill(0x20, 148, 156);
  buf[156] = typeflag.charCodeAt(0);
  buf.write("ustar\0", 257, "binary");
  buf.write("00", 263, "ascii");
  const sum = checksum(buf);
  const oct = sum.toString(8).padStart(6, "0");
  buf.write(oct, 148, "ascii");
  buf[154] = 0;
  buf[155] = 0x20;
  return buf;
}

function normalizedArchiveName(full) {
  if (typeof full !== "string" || full.length === 0) {
    throw new RegistryError(400, "unsafe tarball entry");
  }
  let name = full;
  if (name.startsWith("./")) name = name.slice(2);
  if (name.startsWith("/") || name.includes("\\") || name.includes(":")) {
    throw new RegistryError(400, "unsafe tarball entry");
  }
  let bare = name;
  if (bare.endsWith("/")) bare = bare.slice(0, -1);
  if (bare.length === 0) throw new RegistryError(400, "unsafe tarball entry");
  for (const segment of bare.split("/")) {
    if (segment === "" || segment === "." || segment === "..") {
      throw new RegistryError(400, "unsafe tarball entry");
    }
  }
  return name;
}

function splitUstarName(full) {
  if (Buffer.byteLength(full) <= NAME_LEN) return { name: full, prefix: "" };
  let cut = -1;
  for (let i = 0; i < full.length; i += 1) {
    if (full[i] !== "/") continue;
    const prefix = full.slice(0, i);
    const name = full.slice(i + 1);
    if (prefix.length === 0 || name.length === 0) continue;
    if (Buffer.byteLength(prefix) <= PREFIX_LEN && Buffer.byteLength(name) <= NAME_LEN) {
      cut = i;
    }
  }
  if (cut === -1) throw new RegistryError(400, "invalid tarball");
  return { name: full.slice(cut + 1), prefix: full.slice(0, cut) };
}

export function packUstar(entries) {
  if (!Array.isArray(entries)) throw new RegistryError(400, "invalid tarball");
  const parts = [];
  for (const entry of entries) {
    if (entry === null || typeof entry !== "object" || typeof entry.name !== "string" || entry.name.length === 0) {
      throw new RegistryError(400, "invalid tarball");
    }
    normalizedArchiveName(entry.name);
    const directory = entry.name.endsWith("/");
    let mode;
    let bytes = Buffer.alloc(0);
    if (directory) {
      if (entry.bytes != null && (!Buffer.isBuffer(entry.bytes) || entry.bytes.length !== 0)) {
        throw new RegistryError(400, "invalid tarball");
      }
      if (entry.mode == null) mode = 0o755;
      else if (entry.mode === 0o755) mode = 0o755;
      else throw new RegistryError(400, "invalid tarball");
    } else {
      if (!Buffer.isBuffer(entry.bytes)) throw new RegistryError(400, "invalid tarball");
      bytes = entry.bytes;
      if (entry.mode == null) mode = 0o644;
      else if (entry.mode === 0o644 || entry.mode === 0o755) mode = entry.mode;
      else throw new RegistryError(400, "invalid tarball");
    }
    const split = splitUstarName(entry.name);
    parts.push(buildHeader({
      name: split.name,
      prefix: split.prefix,
      mode,
      size: bytes.length,
      typeflag: directory ? "5" : "0",
    }));
    if (bytes.length > 0) {
      parts.push(bytes);
      const pad = (BLOCK - (bytes.length % BLOCK)) % BLOCK;
      if (pad > 0) parts.push(Buffer.alloc(pad));
    }
  }
  parts.push(Buffer.alloc(BLOCK * 2));
  return gzipSync(Buffer.concat(parts), { level: 9 });
}

function identityOf(full) {
  let name = full;
  if (name.startsWith("./")) name = name.slice(2);
  if (name.endsWith("/")) name = name.slice(0, -1);
  return name;
}

export function inspectTarball(gzipBytes) {
  if (!Buffer.isBuffer(gzipBytes)) throw new RegistryError(400, "invalid tarball");
  if (gzipBytes.length > LIMITS.gzipBytes) throw new RegistryError(413, "tarball too large");
  if (gzipBytes.length < 2 || gzipBytes[0] !== 0x1f || gzipBytes[1] !== 0x8b) {
    throw new RegistryError(400, "invalid tarball");
  }
  let raw;
  try {
    raw = gunzipSync(gzipBytes, { maxOutputLength: LIMITS.gunzipBytes });
  } catch (err) {
    if (err && err.code === "ERR_BUFFER_TOO_LARGE") {
      throw new RegistryError(413, "tarball too large");
    }
    throw new RegistryError(400, "invalid tarball");
  }
  const found = {
    "package.json": null,
    "manifest.json": null,
    "README.md": null,
  };
  const seen = new Set();
  let offset = 0;
  let count = 0;
  let ended = false;
  while (offset + BLOCK <= raw.length) {
    const header = raw.subarray(offset, offset + BLOCK);
    if (header.every((byte) => byte === 0)) {
      ended = true;
      break;
    }
    count += 1;
    if (count > LIMITS.entryMax) throw new RegistryError(400, "invalid tarball");
    if (header.subarray(257, 262).toString("binary") !== "ustar") {
      throw new RegistryError(400, "invalid tarball");
    }
    if (header[262] !== 0 && header[262] !== 0x20) throw new RegistryError(400, "invalid tarball");
    const stored = parseOctal(header.subarray(148, 156));
    if (stored === null || stored !== checksum(header)) throw new RegistryError(400, "invalid tarball");
    const nameField = readField(header.subarray(0, NAME_LEN));
    const prefixField = readField(header.subarray(345, 500));
    if (nameField === null || prefixField === null) throw new RegistryError(400, "invalid tarball");
    const full = prefixField.length > 0 ? `${prefixField}/${nameField}` : nameField;
    const size = parseOctal(header.subarray(124, 136));
    if (size === null || size < 0) throw new RegistryError(400, "invalid tarball");
    offset += BLOCK;
    const payloadBlocks = Math.ceil(size / BLOCK);
    if (offset + payloadBlocks * BLOCK > raw.length) throw new RegistryError(400, "invalid tarball");
    const payload = raw.subarray(offset, offset + size);
    offset += payloadBlocks * BLOCK;
    const typeflag = header[156];
    if (typeflag === 0x31 || typeflag === 0x32 || (typeflag !== 0x30 && typeflag !== 0x00 && typeflag !== 0x35)) {
      throw new RegistryError(400, "unsafe tarball entry");
    }
    if (typeflag === 0x35 && size !== 0) throw new RegistryError(400, "invalid tarball");
    normalizedArchiveName(full);
    if (seen.has(full)) throw new RegistryError(400, "invalid tarball");
    seen.add(full);
    const identity = identityOf(full);
    if ((typeflag === 0x30 || typeflag === 0x00)
      && Object.hasOwn(found, identity)
      && identity.includes("/") === false) {
      if (payload.length > LIMITS.rootFileBytes) throw new RegistryError(413, "tarball too large");
      try {
        new TextDecoder("utf-8", { fatal: true }).decode(payload);
      } catch {
        throw new RegistryError(400, "invalid tarball");
      }
      if (found[identity] !== null) throw new RegistryError(400, "invalid tarball");
      found[identity] = Buffer.from(payload);
    }
  }
  if (!ended && offset !== raw.length) throw new RegistryError(400, "invalid tarball");
  return found;
}
