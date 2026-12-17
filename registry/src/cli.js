import { createHash, timingSafeEqual } from "node:crypto";
import { chmodSync, closeSync, constants, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { LIMITS } from "./limits.js";

const COMMANDS = {
  serve: { flags: new Set(["data", "host", "port"]), maxPositionals: 0 },
  adduser: { flags: new Set(["name", "password", "registry"]), maxPositionals: 0 },
  login: { flags: new Set(["name", "password", "registry"]), maxPositionals: 0 },
  publish: { flags: new Set(["registry", "token"]), maxPositionals: 1 },
  install: { flags: new Set(["out", "registry"]), maxPositionals: 1 },
  search: { flags: new Set(["registry"]), maxPositionals: 1 },
  view: { flags: new Set(["registry"]), maxPositionals: 1 }
};

const AGENT_NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
const LIBRARY_NAME = /^(@?[A-Za-z0-9_.-]+\/)?[A-Za-z0-9][A-Za-z0-9_.-]*$/;
const SEMVER = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;
const REQUEST_TIMEOUT_MS = 30000;

function failure(code, message) {
  return { ok: false, code, message };
}

export function parseArgs(argv) {
  if (!Array.isArray(argv) || argv.length < 2) {
    return { ok: false, code: 2, message: "missing subcommand" };
  }
  const args = argv.slice(2);
  if (args.length === 0) return { ok: false, code: 2, message: "missing subcommand" };
  let command = null;
  const positionals = [];
  const flags = {};
  const early = [];
  function acceptFlag(spec, name, missing, value) {
    if (name.length === 0 || !spec.flags.has(name)) {
      return { ok: false, code: 2, message: `unknown flag --${name}` };
    }
    if (missing) return { ok: false, code: 2, message: `missing value for --${name}` };
    flags[name] = value;
    return null;
  }
  for (let index = 0; index < args.length; index += 1) {
    const token = args[index];
    if (token.startsWith("--")) {
      const name = token.slice(2);
      const value = args[index + 1];
      const missing = value === undefined || value.startsWith("--");
      if (!missing) index += 1;
      if (command === null) {
        early.push({ name, missing, value });
        continue;
      }
      const error = acceptFlag(COMMANDS[command], name, missing, value);
      if (error) return error;
      continue;
    }
    if (command === null) {
      if (!Object.hasOwn(COMMANDS, token)) {
        return { ok: false, code: 2, message: "unknown command" };
      }
      command = token;
      for (const flag of early) {
        const error = acceptFlag(COMMANDS[command], flag.name, flag.missing, flag.value);
        if (error) return error;
      }
      continue;
    }
    positionals.push(token);
    if (positionals.length > COMMANDS[command].maxPositionals) {
      return { ok: false, code: 2, message: "unexpected argument" };
    }
  }
  if (command === null) return { ok: false, code: 2, message: "missing subcommand" };
  if (command === "adduser" || command === "login") {
    if (!flags.name) return { ok: false, code: 2, message: "--name is required" };
    if (!flags.password) return { ok: false, code: 2, message: "--password is required" };
  }
  if (command === "install" && !flags.out) {
    return { ok: false, code: 2, message: "--out is required" };
  }
  if (command === "install" && positionals.length !== 1) {
    return { ok: false, code: 2, message: "version is required" };
  }
  if (command === "search" && (positionals.length !== 1 || positionals[0] === "")) {
    return { ok: false, code: 2, message: "search text is required" };
  }
  if (command === "view" && (positionals.length !== 1 || positionals[0] === "")) {
    return { ok: false, code: 2, message: "name is required" };
  }
  if (Object.hasOwn(flags, "token") && flags.token === "") {
    return { ok: false, code: 2, message: "--token is required" };
  }
  if (command === "serve") {
    const host = flags.host === undefined ? "127.0.0.1" : flags.host;
    if (!/^[A-Za-z0-9.]+$/.test(host)) {
      return { ok: false, code: 2, message: "invalid --host" };
    }
    const portText = flags.port === undefined ? "4873" : flags.port;
    if (!/^(0|[1-9][0-9]*)$/.test(portText)) {
      return { ok: false, code: 2, message: "invalid --port" };
    }
    const port = Number(portText);
    if (port > 65535) return { ok: false, code: 2, message: "invalid --port" };
    flags.host = host;
    flags.port = port;
  }
  return { ok: true, command, positionals, flags };
}

export function resolveRegistry(flags, env) {
  let raw = "http://127.0.0.1:4873";
  if (flags && Object.hasOwn(flags, "registry")) raw = flags.registry;
  else if (env && typeof env.MANIFOLD_REGISTRY === "string" && env.MANIFOLD_REGISTRY !== "") {
    raw = env.MANIFOLD_REGISTRY;
  }
  let url;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, code: 2, message: "invalid registry URL" };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { ok: false, code: 2, message: "invalid registry URL" };
  }
  if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") {
    return { ok: false, code: 2, message: "invalid registry URL" };
  }
  if (url.pathname !== "" && url.pathname !== "/" && !/^\/+$/.test(url.pathname)) {
    return { ok: false, code: 2, message: "invalid registry URL" };
  }
  return { ok: true, registry: url.href.replace(/\/+$/, "") };
}

function validCommandName(name) {
  if (typeof name !== "string" || name.length === 0 || name.includes("..")) return false;
  if (name.includes("/") || name.includes("@")) return LIBRARY_NAME.test(name);
  return AGENT_NAME.test(name);
}

export function parsePackageSpec(spec, options) {
  const versionRequired = Boolean(options && options.versionRequired);
  let name = spec;
  let version;
  if (spec.startsWith("@")) {
    const at = spec.indexOf("@", 1);
    if (at !== -1) {
      name = spec.slice(0, at);
      version = spec.slice(at + 1);
    }
  } else {
    const at = spec.indexOf("@");
    if (at !== -1) {
      name = spec.slice(0, at);
      version = spec.slice(at + 1);
    }
  }
  if (version === "") return { ok: false, code: 2, message: "version is required" };
  if (versionRequired && version === undefined) {
    return { ok: false, code: 2, message: "version is required" };
  }
  if (!validCommandName(name)) return { ok: false, code: 2, message: "invalid name" };
  if (version !== undefined && version !== "latest" && !SEMVER.test(version)) {
    return { ok: false, code: 2, message: "invalid version" };
  }
  return { ok: true, name, version };
}

export function findRepoRoot(cwd, scriptDir) {
  const fromCwd = walkForRepo(resolve(cwd));
  if (fromCwd) return fromCwd;
  if (!scriptDir) return null;
  return walkForRepo(resolve(scriptDir));
}

function walkForRepo(start) {
  let dir = start;
  for (;;) {
    try {
      lstatSync(join(dir, "spec", "schema", "manifest.schema.json"));
      return dir;
    } catch {
      // keep walking
    }
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

export function authFilePath(cwd, env, scriptDir) {
  if (env && typeof env.MANIFOLD_REGISTRY_AUTH === "string" && env.MANIFOLD_REGISTRY_AUTH !== "") {
    return { ok: true, file: resolve(cwd, env.MANIFOLD_REGISTRY_AUTH) };
  }
  const root = findRepoRoot(cwd, scriptDir);
  if (!root) return failure(2, "repo root not found");
  return { ok: true, file: join(root, "registry", "data", "auth.json") };
}

export function resolveServeDataDir(cwd, env, scriptDir, dataFlag) {
  if (typeof dataFlag === "string") return { ok: true, dataDir: resolve(cwd, dataFlag) };
  if (env && typeof env.MANIFOLD_REGISTRY_DATA === "string" && env.MANIFOLD_REGISTRY_DATA !== "") {
    return { ok: true, dataDir: resolve(cwd, env.MANIFOLD_REGISTRY_DATA) };
  }
  const root = findRepoRoot(cwd, scriptDir);
  if (!root) return failure(2, "repo root not found");
  return { ok: true, dataDir: join(root, "registry", "data") };
}

export function writeAuth(file, record) {
  let existing = null;
  try {
    existing = lstatSync(file);
  } catch (err) {
    if (err.code !== "ENOENT") return failure(2, `unreadable path: ${file}`);
  }
  if (existing && existing.isSymbolicLink()) return failure(2, "auth file is a symlink");
  const dir = dirname(file);
  try {
    const dirStat = lstatSync(dir);
    if (dirStat.isSymbolicLink()) return failure(2, "auth file is a symlink");
    if (!dirStat.isDirectory()) return failure(2, `unreadable path: ${dir}`);
  } catch (err) {
    if (err.code !== "ENOENT") return failure(2, `unreadable path: ${dir}`);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700);
  }
  const tmp = `${file}.tmp`;
  try {
    const tmpStat = lstatSync(tmp);
    if (tmpStat.isSymbolicLink()) return failure(2, "auth file is a symlink");
    unlinkSync(tmp);
  } catch (err) {
    if (err.code !== "ENOENT") return failure(2, `unreadable path: ${tmp}`);
  }
  const body = `${JSON.stringify({
    registry: record.registry,
    name: record.name,
    token: record.token
  }, null, 2)}\n`;
  let fd;
  try {
    fd = openSync(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    writeFileSync(fd, body);
  } catch {
    return failure(2, `unreadable path: ${file}`);
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
  try {
    chmodSync(tmp, 0o600);
    renameSync(tmp, file);
    chmodSync(file, 0o600);
  } catch {
    return failure(2, `unreadable path: ${file}`);
  }
  return { ok: true };
}

export function readAuth(file, registry) {
  let st;
  try {
    st = lstatSync(file);
  } catch (err) {
    if (err.code === "ENOENT") return failure(2, "not logged in");
    return failure(2, `unreadable path: ${file}`);
  }
  if (st.isSymbolicLink()) return failure(2, "auth file is a symlink");
  if (!st.isFile()) return failure(2, `unreadable path: ${file}`);
  if ((st.mode & 0o077) !== 0) return failure(2, "auth file mode");
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return failure(2, "invalid JSON: auth.json");
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return failure(2, "invalid JSON: auth.json");
  }
  const { registry: fileRegistry, name, token } = parsed;
  if (
    typeof fileRegistry !== "string" || fileRegistry === "" ||
    typeof name !== "string" || name === "" ||
    typeof token !== "string" || token === ""
  ) {
    return failure(2, "invalid JSON: auth.json");
  }
  if (fileRegistry !== registry) return failure(2, "auth registry mismatch");
  return { ok: true, name, token };
}

export function formatListenLine(running) {
  return `${JSON.stringify({
    ok: true,
    host: running.host,
    port: running.port,
    url: String(running.url).replace(/\/+$/, "")
  })}\n`;
}

function encodePackageName(name) {
  return name.replaceAll("/", "%2F");
}

async function callFetch(fetchImpl, url, init) {
  try {
    const response = await fetchImpl(url, {
      ...init,
      redirect: "error",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });
    return { ok: true, response };
  } catch (err) {
    if (err && err.name === "TimeoutError") return failure(1, "request timed out");
    return failure(1, "request failed");
  }
}

async function httpFailure(response) {
  let message = `HTTP ${response.status}`;
  try {
    const body = JSON.parse(await response.text());
    if (body && typeof body === "object" && typeof body.error === "string") message = body.error;
  } catch {
    // Keep HTTP <status> when the body is not the error object.
  }
  return failure(1, message);
}

function resolveDistTarball(registry, tarball) {
  if (typeof tarball !== "string" || tarball.length === 0) return null;
  let base;
  let url;
  try {
    base = new URL(`${registry}/`);
    url = new URL(tarball, base);
  } catch {
    return null;
  }
  if (url.origin !== base.origin) return null;
  if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") return null;
  if (!url.pathname.startsWith("/v1/packages/")) return null;
  return url.href;
}

function acceptableVersionDocument(body, spec) {
  if (body === null || typeof body !== "object" || Array.isArray(body)) return false;
  if (body.name !== spec.name || typeof body.version !== "string") return false;
  if (spec.version === "latest") {
    if (!SEMVER.test(body.version)) return false;
  } else if (body.version !== spec.version) return false;
  if (body.dist === null || typeof body.dist !== "object" || Array.isArray(body.dist)) return false;
  if (typeof body.dist.integrity !== "string" || !/^sha512-[A-Za-z0-9+/]+={0,2}$/.test(body.dist.integrity)) return false;
  const digest = Buffer.from(body.dist.integrity.slice("sha512-".length), "base64");
  if (digest.length !== 64) return false;
  return typeof body.dist.tarball === "string";
}

function integrityMatches(bytes, expected) {
  const actual = `sha512-${createHash("sha512").update(bytes).digest("base64")}`;
  const left = Buffer.from(actual);
  const right = Buffer.from(String(expected));
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

async function adduserCommand(ctx, flags) {
  const resolved = resolveRegistry(flags, ctx.env);
  if (!resolved.ok) return resolved;
  const call = await callFetch(ctx.fetchImpl, `${resolved.registry}/v1/users`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: flags.name, password: flags.password })
  });
  if (!call.ok) return call;
  if (call.response.status !== 201) return httpFailure(call.response);
  return { ok: true };
}

async function loginCommand(ctx, flags) {
  const resolved = resolveRegistry(flags, ctx.env);
  if (!resolved.ok) return resolved;
  const call = await callFetch(ctx.fetchImpl, `${resolved.registry}/v1/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: flags.name, password: flags.password })
  });
  if (!call.ok) return call;
  if (call.response.status !== 200) return httpFailure(call.response);
  let body;
  try {
    body = await call.response.json();
  } catch {
    return failure(1, "bad login response");
  }
  if (
    body === null || typeof body !== "object" || Array.isArray(body) ||
    typeof body.token !== "string" || body.token === "" ||
    typeof body.name !== "string" || body.name === "" ||
    body.name !== flags.name
  ) {
    return failure(1, "bad login response");
  }
  const located = authFilePath(ctx.cwd, ctx.env, ctx.scriptDir);
  if (!located.ok) return located;
  return writeAuth(located.file, { registry: resolved.registry, name: flags.name, token: body.token });
}

async function publishCommand(ctx, flags, positionals) {
  const resolved = resolveRegistry(flags, ctx.env);
  if (!resolved.ok) return resolved;
  let token = flags.token;
  if (token === undefined) {
    const located = authFilePath(ctx.cwd, ctx.env, ctx.scriptDir);
    if (!located.ok) return located;
    const auth = readAuth(located.file, resolved.registry);
    if (!auth.ok) return auth;
    token = auth.token;
  }
  const { packDirectory } = await import("./pack.js");
  const packed = packDirectory(resolve(ctx.cwd, positionals[0] ?? "."));
  if (!packed.ok) return packed;
  const call = await callFetch(ctx.fetchImpl, `${resolved.registry}/v1/packages/${encodePackageName(packed.document.name)}`, {
    method: "PUT",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`
    },
    body: JSON.stringify(packed.document)
  });
  if (!call.ok) return call;
  if (call.response.status !== 201) return httpFailure(call.response);
  return { ok: true };
}

async function searchCommand(ctx, flags, positionals) {
  const resolved = resolveRegistry(flags, ctx.env);
  if (!resolved.ok) return resolved;
  const call = await callFetch(ctx.fetchImpl, `${resolved.registry}/v1/packages?q=${encodeURIComponent(positionals[0])}`, {
    method: "GET"
  });
  if (!call.ok) return call;
  if (call.response.status !== 200) return httpFailure(call.response);
  let body;
  try {
    body = await call.response.json();
  } catch {
    return failure(1, "bad search response");
  }
  if (body === null || typeof body !== "object" || Array.isArray(body) || !Array.isArray(body.packages)) {
    return failure(1, "bad search response");
  }
  return { ok: true, stdout: `${JSON.stringify(body)}\n` };
}

async function viewCommand(ctx, flags, positionals) {
  const spec = parsePackageSpec(positionals[0], { versionRequired: false });
  if (!spec.ok) return spec;
  const resolved = resolveRegistry(flags, ctx.env);
  if (!resolved.ok) return resolved;
  let path = `/v1/packages/${encodePackageName(spec.name)}`;
  if (spec.version !== undefined) path += `/${encodeURIComponent(spec.version)}`;
  const call = await callFetch(ctx.fetchImpl, `${resolved.registry}${path}`, { method: "GET" });
  if (!call.ok) return call;
  if (call.response.status !== 200) return httpFailure(call.response);
  let body;
  try {
    body = await call.response.json();
  } catch {
    return failure(1, "bad view response");
  }
  if (body === null || typeof body !== "object" || Array.isArray(body)) return failure(1, "bad view response");
  return { ok: true, stdout: `${JSON.stringify(body)}\n` };
}

async function installCommand(ctx, flags, positionals) {
  const spec = parsePackageSpec(positionals[0], { versionRequired: true });
  if (!spec.ok) return spec;
  const resolved = resolveRegistry(flags, ctx.env);
  if (!resolved.ok) return resolved;
  const outDir = resolve(ctx.cwd, flags.out);
  const outCheck = checkInstallOut(outDir);
  if (!outCheck.ok) return outCheck;
  const docUrl = `${resolved.registry}/v1/packages/${encodePackageName(spec.name)}/${encodeURIComponent(spec.version)}`;
  const docCall = await callFetch(ctx.fetchImpl, docUrl, { method: "GET" });
  if (!docCall.ok) return docCall;
  if (docCall.response.status !== 200) return httpFailure(docCall.response);
  let document;
  try {
    document = await docCall.response.json();
  } catch {
    return failure(1, "bad version document");
  }
  if (!acceptableVersionDocument(document, spec)) return failure(1, "bad version document");
  const tarballUrl = resolveDistTarball(resolved.registry, document.dist.tarball);
  if (!tarballUrl) return failure(1, "bad version document");
  const byteCall = await callFetch(ctx.fetchImpl, tarballUrl, { method: "GET" });
  if (!byteCall.ok) return byteCall;
  if (byteCall.response.status !== 200) return httpFailure(byteCall.response);
  const contentType = byteCall.response.headers.get("content-type") ?? "";
  if (!contentType.startsWith("application/gzip")) return failure(1, `HTTP ${byteCall.response.status}`);
  const gzip = Buffer.from(await byteCall.response.arrayBuffer());
  if (gzip.length > LIMITS.gzipBytes) return failure(3, "tarball exceeds 20 MiB");
  if (!integrityMatches(gzip, document.dist.integrity)) return failure(1, "integrity mismatch");
  let extractTarball;
  try {
    ({ extractTarball } = await import("./pack.js"));
  } catch {
    return failure(3, "invalid tarball");
  }
  return extractTarball(gzip, outDir);
}

function checkInstallOut(outDir) {
  let st;
  try {
    st = lstatSync(outDir);
  } catch (err) {
    if (err.code === "ENOENT") return { ok: true };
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
  return { ok: true };
}

async function serveCommand(ctx, flags, stdout) {
  const data = resolveServeDataDir(ctx.cwd, ctx.env, ctx.scriptDir, flags.data);
  if (!data.ok) return data;
  let listen;
  try {
    ({ listen } = await import("./server.js"));
  } catch {
    return failure(1, "request failed");
  }
  if (typeof listen !== "function") return failure(1, "request failed");
  let running;
  try {
    running = await listen({ dataDir: data.dataDir, host: flags.host, port: flags.port });
  } catch {
    return failure(1, "request failed");
  }
  stdout.write(formatListenLine(running));
  return { ok: true };
}

export async function runCli(options) {
  const stdout = options.stdout ?? process.stdout;
  const stderr = options.stderr ?? process.stderr;
  const ctx = {
    env: options.env ?? process.env,
    cwd: options.cwd ?? process.cwd(),
    scriptDir: options.scriptDir ?? import.meta.dirname,
    fetchImpl: options.fetch ?? globalThis.fetch
  };
  const parsed = parseArgs(options.argv);
  if (!parsed.ok) {
    stderr.write(`${parsed.message}\n`);
    return parsed.code;
  }
  let result;
  if (parsed.command === "serve") result = await serveCommand(ctx, parsed.flags, stdout);
  else if (parsed.command === "adduser") result = await adduserCommand(ctx, parsed.flags);
  else if (parsed.command === "login") result = await loginCommand(ctx, parsed.flags);
  else if (parsed.command === "publish") result = await publishCommand(ctx, parsed.flags, parsed.positionals);
  else if (parsed.command === "install") result = await installCommand(ctx, parsed.flags, parsed.positionals);
  else if (parsed.command === "search") result = await searchCommand(ctx, parsed.flags, parsed.positionals);
  else result = await viewCommand(ctx, parsed.flags, parsed.positionals);
  if (!result.ok) {
    stderr.write(`${result.message}\n`);
    return result.code;
  }
  if (result.stdout) stdout.write(result.stdout);
  return 0;
}
