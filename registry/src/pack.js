import { chmodSync, closeSync, constants, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { gunzipSync } from "node:zlib";
import { LIMITS } from "./limits.js";
import { inspectTarball, packUstar, sriSha512 } from "./tarball.js";

const BLOCK = 512;
const AGENT_NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
const LIBRARY_NAME = /^(@?[A-Za-z0-9_.-]+\/)?[A-Za-z0-9][A-Za-z0-9_.-]*$/;
const SEMVER = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;

function failure(code, message) {
  return { ok: false, code, message };
}

function isCleanText(value, min, max) {
  if (typeof value !== "string") return false;
  if (value.length < min || value.length > max) return false;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return false;
  }
  return true;
}

function relPosix(root, abs) {
  return relative(root, abs).split(sep).join("/");
}

function ustarNameFits(name) {
  if (Buffer.byteLength(name) <= 100) return true;
  for (let index = 0; index < name.length; index += 1) {
    if (name[index] !== "/") continue;
    const prefix = name.slice(0, index);
    const rest = name.slice(index + 1);
    if (rest.length > 0 && Buffer.byteLength(prefix) <= 155 && Buffer.byteLength(rest) <= 100) return true;
  }
  return false;
}

function readJson(abs, label) {
  let bytes;
  try {
    bytes = readFileSync(abs);
  } catch {
    return failure(2, `unreadable path: ${abs}`);
  }
  let value;
  try {
    value = JSON.parse(bytes.toString("utf8"));
  } catch {
    return failure(2, `invalid JSON: ${label}`);
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return failure(2, `invalid JSON: ${label}`);
  }
  return { ok: true, value, bytes };
}

function walk(root) {
  const found = [];
  function visit(dir) {
    let names;
    try {
      names = readdirSync(dir);
    } catch {
      return failure(2, `unreadable path: ${dir}`);
    }
    for (const name of names) {
      const abs = join(dir, name);
      const rel = relPosix(root, abs);
      if (rel.split("/").some((part) => part === "node_modules" || part === ".git")) continue;
      let st;
      try {
        st = lstatSync(abs);
      } catch {
        return failure(2, `unreadable path: ${abs}`);
      }
      if (st.isSymbolicLink()) return failure(3, `symlink: ${rel}`);
      if (st.isDirectory()) {
        found.push({ rel, abs, directory: true, mode: 0o755 });
        const child = visit(abs);
        if (!child.ok) return child;
        continue;
      }
      if (st.isFile()) {
        found.push({ rel, abs, directory: false, mode: (st.mode & 0o100) !== 0 ? 0o755 : 0o644 });
        continue;
      }
      return failure(3, `unsupported entry: ${rel}`);
    }
    return { ok: true };
  }
  const visited = visit(root);
  if (!visited.ok) return visited;
  found.sort((left, right) => Buffer.compare(Buffer.from(left.rel), Buffer.from(right.rel)));
  return { ok: true, found };
}

function requiredText(value, field) {
  if (typeof value !== "string" || value.length < 1) return failure(3, `manifest ${field} is required`);
  if (!isCleanText(value, 1, 4096)) return failure(3, `manifest ${field} is invalid`);
  return { ok: true, value };
}

function libraryString(pkg, key) {
  if (!Object.hasOwn(pkg, key)) return { ok: true, value: "" };
  if (!isCleanText(pkg[key], 0, 4096)) return failure(3, `package.json ${key}`);
  return { ok: true, value: pkg[key] };
}

function libraryAuthor(pkg) {
  if (!Object.hasOwn(pkg, "author")) return { ok: true, value: "" };
  const author = pkg.author;
  if (typeof author === "string") {
    if (!isCleanText(author, 0, 4096)) return failure(3, "package.json author");
    return { ok: true, value: author };
  }
  if (author && typeof author === "object" && !Array.isArray(author) && typeof author.name === "string") {
    if (!isCleanText(author.name, 0, 4096)) return failure(3, "package.json author");
    return { ok: true, value: author.name };
  }
  return failure(3, "package.json author");
}

function keywordList(pkg, fallback) {
  if (!pkg || !Object.hasOwn(pkg, "keywords")) return { ok: true, value: fallback };
  if (!Array.isArray(pkg.keywords) || !pkg.keywords.every((item) => typeof item === "string")) {
    return failure(3, "package.json keywords");
  }
  return { ok: true, value: pkg.keywords };
}

function validAgentName(name) {
  return typeof name === "string" && !name.includes("..") && AGENT_NAME.test(name);
}

function validLibraryName(name) {
  return typeof name === "string" && !name.includes("..") && LIBRARY_NAME.test(name);
}

function thrownMessage(err) {
  return err && typeof err.message === "string" && err.message !== "" ? err.message : "invalid tarball";
}

export function packDirectory(dir) {
  let rootStat;
  try {
    rootStat = lstatSync(dir);
  } catch {
    return failure(2, `unreadable path: ${dir}`);
  }
  if (rootStat.isSymbolicLink()) return failure(3, "symlink: .");
  if (!rootStat.isDirectory()) return failure(2, `unreadable path: ${dir}`);
  const walked = walk(dir);
  if (!walked.ok) return walked;
  const manifestEntry = walked.found.find((entry) => entry.rel === "manifest.json" && !entry.directory);
  const packageEntry = walked.found.find((entry) => entry.rel === "package.json" && !entry.directory);
  const readmeEntry = walked.found.find((entry) => entry.rel === "README.md" && !entry.directory);
  if (!manifestEntry && !packageEntry) return failure(3, "missing manifest.json or package.json");

  let readme = "";
  if (readmeEntry) {
    let readmeBytes;
    try {
      readmeBytes = readFileSync(readmeEntry.abs);
    } catch {
      return failure(2, `unreadable path: ${readmeEntry.abs}`);
    }
    try {
      readme = new TextDecoder("utf-8", { fatal: true }).decode(readmeBytes);
    } catch {
      return failure(3, "README.md is not utf-8");
    }
  }

  let kind;
  let document;
  let synthesized = null;
  if (manifestEntry) {
    kind = "agent";
    const manifestJson = readJson(manifestEntry.abs, "manifest.json");
    if (!manifestJson.ok) return manifestJson;
    const manifest = manifestJson.value;
    if (!validAgentName(manifest.name)) return failure(3, "manifest name is invalid");
    if (typeof manifest.version !== "string" || !SEMVER.test(manifest.version)) {
      return failure(3, "manifest version is invalid");
    }
    const description = requiredText(manifest.description, "description");
    if (!description.ok) return description;
    const author = requiredText(manifest.author, "author");
    if (!author.ok) return author;
    const license = requiredText(manifest.license, "license");
    if (!license.ok) return license;
    let packageValue = null;
    if (packageEntry) {
      const packageJson = readJson(packageEntry.abs, "package.json");
      if (!packageJson.ok) return packageJson;
      packageValue = packageJson.value;
      if (packageValue.name !== manifest.name) return failure(3, "package.json name disagrees with manifest");
      if (packageValue.version !== manifest.version) return failure(3, "package.json version disagrees with manifest");
    }
    const keywords = keywordList(packageValue, ["agent"]);
    if (!keywords.ok) return keywords;
    if (!packageEntry) {
      synthesized = Buffer.from(`${JSON.stringify({
        name: manifest.name,
        version: manifest.version,
        description: description.value,
        author: author.value,
        license: license.value,
        type: "module"
      }, null, 2)}\n`);
    }
    document = {
      name: manifest.name,
      version: manifest.version,
      description: description.value,
      author: author.value,
      license: license.value,
      keywords: keywords.value,
      readme,
      agent: true,
      manifest,
      dist: { integrity: "", tarball: "" }
    };
  } else {
    kind = "library";
    const packageJson = readJson(packageEntry.abs, "package.json");
    if (!packageJson.ok) return packageJson;
    const pkg = packageJson.value;
    if (!validLibraryName(pkg.name)) return failure(3, "package name is invalid");
    if (typeof pkg.version !== "string" || !SEMVER.test(pkg.version)) {
      return failure(3, "package version is invalid");
    }
    const description = libraryString(pkg, "description");
    if (!description.ok) return description;
    const license = libraryString(pkg, "license");
    if (!license.ok) return license;
    const author = libraryAuthor(pkg);
    if (!author.ok) return author;
    const keywords = keywordList(pkg, []);
    if (!keywords.ok) return keywords;
    document = {
      name: pkg.name,
      version: pkg.version,
      description: description.value,
      author: author.value,
      license: license.value,
      keywords: keywords.value,
      readme,
      agent: false,
      dist: { integrity: "", tarball: "" }
    };
  }

  const entries = [];
  for (const item of walked.found) {
    const tarName = item.directory ? `${item.rel}/` : item.rel;
    if (!ustarNameFits(tarName)) return failure(3, `path too long: ${item.rel}`);
    if (item.directory) {
      entries.push({ name: tarName, mode: 0o755 });
      continue;
    }
    let bytes;
    try {
      bytes = readFileSync(item.abs);
    } catch {
      return failure(2, `unreadable path: ${item.abs}`);
    }
    entries.push({ name: tarName, bytes, mode: item.mode });
  }
  if (synthesized) {
    if (!ustarNameFits("package.json")) return failure(3, "path too long: package.json");
    entries.push({ name: "package.json", bytes: synthesized, mode: 0o644 });
    entries.sort((left, right) => {
      const a = left.name.endsWith("/") ? left.name.slice(0, -1) : left.name;
      const b = right.name.endsWith("/") ? right.name.slice(0, -1) : right.name;
      return Buffer.compare(Buffer.from(a), Buffer.from(b));
    });
  }

  let gzip;
  try {
    gzip = packUstar(entries);
  } catch (err) {
    const message = thrownMessage(err);
    if (message === "tarball too large") return failure(3, "tarball exceeds 20 MiB");
    return failure(3, message);
  }
  if (!Buffer.isBuffer(gzip)) gzip = Buffer.from(gzip);
  if (gzip.length > LIMITS.gzipBytes) return failure(3, "tarball exceeds 20 MiB");
  let integrity;
  try {
    integrity = sriSha512(gzip);
  } catch (err) {
    return failure(3, thrownMessage(err));
  }
  try {
    inspectTarball(gzip);
  } catch (err) {
    const message = thrownMessage(err);
    if (message === "tarball too large") return failure(3, "tarball exceeds 20 MiB");
    return failure(3, message);
  }
  document.dist = { integrity, tarball: gzip.toString("base64") };
  return { ok: true, kind, document, gzip };
}

function cString(buf) {
  const nul = buf.indexOf(0);
  const slice = nul === -1 ? buf : buf.subarray(0, nul);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(slice);
  } catch {
    return null;
  }
}

function parseOctal(buf) {
  const text = cString(buf);
  if (text === null) return null;
  const trimmed = text.trim();
  if (trimmed === "") return 0;
  if (!/^[0-7]+$/.test(trimmed)) return null;
  return Number.parseInt(trimmed, 8);
}

function headerChecksum(block) {
  let sum = 0;
  for (let index = 0; index < BLOCK; index += 1) {
    sum += index >= 148 && index < 156 ? 0x20 : block[index];
  }
  return sum;
}

function readHeader(block) {
  if (block.length < BLOCK) return failure(3, "bad tar checksum");
  if (block.every((byte) => byte === 0)) return { ok: true, end: true };
  const recorded = parseOctal(block.subarray(148, 156));
  if (recorded === null || recorded !== headerChecksum(block)) return failure(3, "bad tar checksum");
  if (block.subarray(257, 262).toString("binary") !== "ustar") return failure(3, "bad tar checksum");
  if (block[262] !== 0 && block[262] !== 0x20) return failure(3, "bad tar checksum");
  const nameField = cString(block.subarray(0, 100));
  const prefixField = cString(block.subarray(345, 500));
  if (nameField === null || prefixField === null) return failure(3, "bad tar checksum");
  const size = parseOctal(block.subarray(124, 136));
  const mode = parseOctal(block.subarray(100, 108));
  if (size === null || mode === null) return failure(3, "bad tar checksum");
  return {
    ok: true,
    end: false,
    name: prefixField === "" ? nameField : `${prefixField}/${nameField}`,
    typeflag: block[156],
    size,
    mode
  };
}

function classifyEntry(parsed) {
  const flag = parsed.typeflag;
  if (flag === 0x31 || flag === 0x32) return failure(3, `link entry: ${parsed.name}`);
  if (flag !== 0x30 && flag !== 0x00 && flag !== 0x35) {
    return failure(3, `unsupported entry: ${parsed.name}`);
  }
  const directory = flag === 0x35;
  let pathName = parsed.name;
  if (directory && pathName.endsWith("/")) pathName = pathName.slice(0, -1);
  if (pathName.includes("\\") || pathName.startsWith("/") || parsed.name.startsWith("/")) {
    return failure(3, `path escapes --out: ${parsed.name}`);
  }
  const segments = pathName.split("/");
  if (segments.length === 0 || segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
    return failure(3, `path escapes --out: ${parsed.name}`);
  }
  return { ok: true, directory, segments, displayName: parsed.name, mode: parsed.mode, size: parsed.size };
}

function parseTar(tar) {
  const entries = [];
  let offset = 0;
  let sawEnd = false;
  while (offset + BLOCK <= tar.length) {
    const header = readHeader(tar.subarray(offset, offset + BLOCK));
    offset += BLOCK;
    if (!header.ok) return header;
    if (header.end) {
      sawEnd = true;
      break;
    }
    const kind = classifyEntry(header);
    if (!kind.ok) return kind;
    if (kind.directory && header.size !== 0) return failure(3, `unsupported entry: ${header.name}`);
    if (offset + header.size > tar.length) return failure(3, "bad tar checksum");
    const bytes = Buffer.from(tar.subarray(offset, offset + header.size));
    const padded = Math.ceil(header.size / BLOCK) * BLOCK;
    if (header.size !== 0 && offset + padded > tar.length) return failure(3, "bad tar checksum");
    offset += padded;
    entries.push({ ...kind, bytes });
  }
  if (!sawEnd) return failure(3, "bad tar checksum");
  return { ok: true, entries };
}

export function checkOutDir(outDir) {
  let st;
  try {
    st = lstatSync(outDir);
  } catch (err) {
    if (err.code === "ENOENT") return { ok: true, exists: false };
    return failure(2, `unreadable path: ${outDir}`);
  }
  if (st.isSymbolicLink()) return failure(2, "out is a symlink");
  if (!st.isDirectory()) return failure(2, "out is not a directory");
  let names;
  try {
    names = readdirSync(outDir);
  } catch {
    return failure(2, `unreadable path: ${outDir}`);
  }
  if (names.length !== 0) return failure(2, "out is not empty");
  return { ok: true, exists: true };
}

function archiveConflict(entries) {
  const files = new Set();
  const dirs = new Set();
  for (const entry of entries) {
    const name = entry.segments.join("/");
    if (files.has(name) || dirs.has(name)) return failure(3, `unsupported entry: ${entry.displayName}`);
    let parent = "";
    for (let index = 0; index < entry.segments.length - 1; index += 1) {
      parent = parent === "" ? entry.segments[index] : `${parent}/${entry.segments[index]}`;
      if (files.has(parent)) return failure(3, `unsupported entry: ${entry.displayName}`);
    }
    if (entry.directory) dirs.add(name);
    else files.add(name);
  }
  return null;
}

function insideRoot(root, segments) {
  const target = resolve(root, ...segments);
  return target === root || target.startsWith(root + sep);
}

function assertParents(outReal, segments) {
  for (let index = 0; index < segments.length; index += 1) {
    const rel = segments.slice(0, index + 1).join("/");
    const abs = join(outReal, ...segments.slice(0, index + 1));
    let st;
    try {
      st = lstatSync(abs);
    } catch (err) {
      if (err.code === "ENOENT") return null;
      return failure(2, `unreadable path: ${abs}`);
    }
    if (st.isSymbolicLink()) return failure(3, `symlink in --out: ${rel}`);
    if (!st.isDirectory()) return failure(3, `unsupported entry: ${rel}`);
  }
  return null;
}

export function extractTarball(gzip, outDir) {
  const bytes = Buffer.isBuffer(gzip) ? gzip : Buffer.from(gzip);
  if (bytes.length > LIMITS.gzipBytes) return failure(3, "tarball exceeds 20 MiB");
  const checked = checkOutDir(outDir);
  if (!checked.ok) return checked;
  if (bytes.length < 2 || bytes[0] !== 0x1f || bytes[1] !== 0x8b) return failure(3, "not a gzip tarball");
  let tar;
  try {
    tar = gunzipSync(bytes, { maxOutputLength: LIMITS.gunzipBytes });
  } catch (err) {
    if (err && err.code === "ERR_BUFFER_TOO_LARGE") return failure(3, "tarball exceeds 64 MiB");
    return failure(3, "not a gzip tarball");
  }
  if (tar.length > LIMITS.gunzipBytes) return failure(3, "tarball exceeds 64 MiB");
  const parsed = parseTar(tar);
  if (!parsed.ok) return parsed;
  const conflict = archiveConflict(parsed.entries);
  if (conflict) return conflict;
  const planned = resolve(outDir);
  for (const entry of parsed.entries) {
    if (!insideRoot(planned, entry.segments)) return failure(3, `path escapes --out: ${entry.displayName}`);
  }
  const restoreOut = () => {
    if (!checked.exists) {
      rmSync(outDir, { recursive: true, force: true });
      return;
    }
    for (const name of readdirSync(outDir)) rmSync(join(outDir, name), { recursive: true, force: true });
  };
  if (!checked.exists) mkdirSync(outDir, { recursive: true, mode: 0o755 });
  let outReal;
  try {
    outReal = realpathSync(outDir);
  } catch {
    restoreOut();
    return failure(2, `unreadable path: ${outDir}`);
  }
  const fail = (result) => {
    restoreOut();
    return result;
  };
  try {
    for (const entry of parsed.entries) {
      if (!insideRoot(outReal, entry.segments)) return fail(failure(3, `path escapes --out: ${entry.displayName}`));
      const parentError = assertParents(outReal, entry.segments.slice(0, -1));
      if (parentError) return fail(parentError);
      const target = resolve(outReal, ...entry.segments);
      if (entry.segments.length > 1) {
        mkdirSync(join(outReal, ...entry.segments.slice(0, -1)), { recursive: true, mode: 0o755 });
      }
      if (entry.directory) {
        mkdirSync(target, { recursive: true, mode: 0o755 });
        chmodSync(target, 0o755);
        continue;
      }
      const mode = (entry.mode & 0o100) !== 0 ? 0o755 : 0o644;
      let fd;
      try {
        fd = openSync(target, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, mode);
      } catch (err) {
        if (err && err.code === "ELOOP") return fail(failure(3, `symlink in --out: ${entry.displayName}`));
        return fail(failure(3, `unsupported entry: ${entry.displayName}`));
      }
      try {
        writeFileSync(fd, entry.bytes);
      } finally {
        closeSync(fd);
      }
      chmodSync(target, mode);
    }
  } catch {
    return fail(failure(3, "unsupported entry"));
  }
  return { ok: true };
}
