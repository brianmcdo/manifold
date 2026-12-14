import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import test from "node:test";
import {
  authFilePath,
  findRepoRoot,
  formatListenLine,
  parseArgs,
  parsePackageSpec,
  readAuth,
  resolveRegistry,
  resolveServeDataDir,
  runCli,
  writeAuth
} from "../src/cli.js";

const tempDirs = [];

test.after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), "manifold-cli-"));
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

function argv(args) {
  return ["node", "manifold-registry", ...args];
}

test("parseArgs requires a known subcommand", () => {
  assert.deepEqual(parseArgs(["node", "manifold-registry"]), {
    ok: false,
    code: 2,
    message: "missing subcommand"
  });
  assert.deepEqual(parseArgs(argv(["nope"])), {
    ok: false,
    code: 2,
    message: "unknown command"
  });
});

test("parseArgs rejects unknown flags, attached values, and missing values", () => {
  assert.deepEqual(parseArgs(argv(["serve", "--port=4873"])), {
    ok: false,
    code: 2,
    message: "unknown flag --port=4873"
  });
  assert.deepEqual(parseArgs(argv(["serve", "--"])), {
    ok: false,
    code: 2,
    message: "unknown flag --"
  });
  assert.deepEqual(parseArgs(argv(["serve", "--port"])), {
    ok: false,
    code: 2,
    message: "missing value for --port"
  });
  assert.deepEqual(parseArgs(argv(["serve", "--port", "--host"])), {
    ok: false,
    code: 2,
    message: "missing value for --port"
  });
  assert.deepEqual(parseArgs(argv(["serve", "--name", "alice"])), {
    ok: false,
    code: 2,
    message: "unknown flag --name"
  });
});

test("parseArgs accepts flags and positionals in either order", () => {
  const parsed = parseArgs(argv(["--out", "dest", "install", "citation-researcher@1.0.0"]));
  assert.equal(parsed.ok, true);
  assert.equal(parsed.command, "install");
  assert.deepEqual(parsed.positionals, ["citation-researcher@1.0.0"]);
  assert.equal(parsed.flags.out, "dest");
});

test("parseArgs rejects a second positional and empty required flags", () => {
  assert.equal(parseArgs(argv(["search", "one", "two"])).message, "unexpected argument");
  assert.equal(parseArgs(argv(["publish", "a", "b"])).message, "unexpected argument");
  assert.equal(parseArgs(argv(["serve", "extra"])).message, "unexpected argument");
  assert.equal(parseArgs(argv(["adduser", "--password", "secret"])).message, "--name is required");
  assert.equal(parseArgs(argv(["login", "--name", "", "--password", "secret"])).message, "--name is required");
  assert.equal(parseArgs(argv(["adduser", "--name", "alice", "--password", ""])).message, "--password is required");
  assert.equal(parseArgs(argv(["publish", "--token", ""])).message, "--token is required");
  assert.equal(parseArgs(argv(["search"])).message, "search text is required");
  assert.equal(parseArgs(argv(["view"])).message, "name is required");
  assert.equal(parseArgs(argv(["install", "--out", "dest"])).message, "version is required");
  assert.equal(parseArgs(argv(["install", "citation-researcher@1.0.0"])).message, "--out is required");
});

test("parseArgs defaults and checks serve host and port", () => {
  const defaults = parseArgs(argv(["serve"]));
  assert.equal(defaults.ok, true);
  assert.equal(defaults.flags.host, "127.0.0.1");
  assert.equal(defaults.flags.port, 4873);
  const ephemeral = parseArgs(argv(["serve", "--port", "0", "--host", "localhost"]));
  assert.equal(ephemeral.flags.host, "localhost");
  assert.equal(ephemeral.flags.port, 0);
  assert.equal(parseArgs(argv(["serve", "--host", "127.0.0.1:4873"])).message, "invalid --host");
  assert.equal(parseArgs(argv(["serve", "--port", "65536"])).message, "invalid --port");
  assert.equal(parseArgs(argv(["serve", "--port", "08"])).message, "invalid --port");
  assert.equal(parseArgs(argv(["serve", "--port", "-1"])).message, "invalid --port");
  assert.equal(parseArgs(argv(["publish"])).ok, true);
  assert.deepEqual(parseArgs(argv(["publish"])).positionals, []);
});

test("resolveRegistry applies flag, env, then the loopback default", () => {
  assert.deepEqual(resolveRegistry({}, {}), { ok: true, registry: "http://127.0.0.1:4873" });
  assert.deepEqual(resolveRegistry({}, { MANIFOLD_REGISTRY: "" }), {
    ok: true,
    registry: "http://127.0.0.1:4873"
  });
  assert.deepEqual(resolveRegistry({}, { MANIFOLD_REGISTRY: "http://127.0.0.1:9/" }), {
    ok: true,
    registry: "http://127.0.0.1:9"
  });
  assert.deepEqual(
    resolveRegistry({ registry: "https://127.0.0.1:9///" }, { MANIFOLD_REGISTRY: "http://127.0.0.1:1" }),
    { ok: true, registry: "https://127.0.0.1:9" }
  );
  for (const raw of [
    "ftp://127.0.0.1",
    "http://user:secret@127.0.0.1",
    "http://127.0.0.1:4873/extra",
    "http://127.0.0.1:4873?q=1",
    "http://127.0.0.1:4873#frag",
    "not a url"
  ]) {
    assert.equal(resolveRegistry({ registry: raw }, {}).message, "invalid registry URL", raw);
  }
  assert.equal(resolveRegistry({}, { MANIFOLD_REGISTRY: "http://127.0.0.1/nope" }).message, "invalid registry URL");
});

test("parsePackageSpec splits scoped names at the second @", () => {
  assert.deepEqual(parsePackageSpec("citation-researcher@1.0.0", { versionRequired: true }), {
    ok: true,
    name: "citation-researcher",
    version: "1.0.0"
  });
  assert.deepEqual(parsePackageSpec("citation-researcher@latest", { versionRequired: true }), {
    ok: true,
    name: "citation-researcher",
    version: "latest"
  });
  assert.deepEqual(parsePackageSpec("citation-researcher", { versionRequired: false }), {
    ok: true,
    name: "citation-researcher",
    version: undefined
  });
  assert.deepEqual(parsePackageSpec("@manifold/hooks@1.0.0", { versionRequired: true }), {
    ok: true,
    name: "@manifold/hooks",
    version: "1.0.0"
  });
  assert.deepEqual(parsePackageSpec("@manifold/hooks", { versionRequired: false }), {
    ok: true,
    name: "@manifold/hooks",
    version: undefined
  });
  assert.equal(parsePackageSpec("@manifold/hooks@1.0.0+build.1", { versionRequired: true }).version, "1.0.0+build.1");
  assert.equal(parsePackageSpec("citation-researcher@", { versionRequired: false }).message, "version is required");
  assert.equal(parsePackageSpec("citation-researcher", { versionRequired: true }).message, "version is required");
  assert.equal(parsePackageSpec("@manifold/hooks", { versionRequired: true }).message, "version is required");
  assert.equal(parsePackageSpec("citation-researcher@1.0", { versionRequired: true }).message, "invalid version");
  assert.equal(parsePackageSpec("Citation", { versionRequired: false }).message, "invalid name");
  assert.equal(parsePackageSpec("@scope/foo..bar@1.0.0", { versionRequired: true }).message, "invalid name");
});

test("findRepoRoot walks cwd and then the bin directory", () => {
  const repo = repoRoot();
  assert.equal(findRepoRoot(repo, tempDir()), repo);
  assert.equal(findRepoRoot(tempDir(), join(repo, "registry", "bin")), repo);
  assert.equal(findRepoRoot(tempDir(), tempDir()), null);
});

test("authFilePath prefers MANIFOLD_REGISTRY_AUTH and otherwise uses the repo data dir", () => {
  const repo = repoRoot();
  const cwd = tempDir();
  const override = authFilePath(cwd, { MANIFOLD_REGISTRY_AUTH: "secret/auth.json" }, tempDir());
  assert.equal(override.file, join(cwd, "secret", "auth.json"));
  const fallback = authFilePath(tempDir(), {}, join(repo, "registry", "bin"));
  assert.equal(fallback.file, join(repo, "registry", "data", "auth.json"));
  const missing = authFilePath(tempDir(), { MANIFOLD_REGISTRY_AUTH: "" }, tempDir());
  assert.equal(missing.message, "repo root not found");
});

test("writeAuth creates a 0600 file and a 0700 parent", () => {
  const dir = tempDir();
  const file = join(dir, "data", "auth.json");
  const written = writeAuth(file, {
    registry: "http://127.0.0.1:9",
    name: "alice",
    token: "tok"
  });
  assert.deepEqual(written, { ok: true });
  assert.equal(lstatSync(file).mode & 0o777, 0o600);
  assert.equal(lstatSync(join(dir, "data")).mode & 0o777, 0o700);
  assert.equal(
    readFileSync(file, "utf8"),
    `${JSON.stringify({ registry: "http://127.0.0.1:9", name: "alice", token: "tok" }, null, 2)}\n`
  );
  const read = readAuth(file, "http://127.0.0.1:9");
  assert.deepEqual(read, { ok: true, name: "alice", token: "tok" });
  assert.equal(readAuth(file, "http://127.0.0.1:4873").message, "auth registry mismatch");
});

test("writeAuth refuses a symlink and readAuth refuses a loose mode", () => {
  const dir = tempDir();
  const target = join(dir, "target.json");
  writeFileSync(target, "keep\n");
  const link = join(dir, "auth.json");
  symlinkSync(target, link);
  assert.equal(writeAuth(link, { registry: "http://127.0.0.1:9", name: "alice", token: "tok" }).message, "auth file is a symlink");
  assert.equal(readFileSync(target, "utf8"), "keep\n");
  const loose = join(dir, "loose.json");
  writeFileSync(loose, "{}\n", { mode: 0o644 });
  chmodSync(loose, 0o644);
  assert.equal(readAuth(loose, "http://127.0.0.1:9").message, "auth file mode");
  assert.equal(readAuth(join(dir, "missing.json"), "http://127.0.0.1:9").message, "not logged in");
  const bad = join(dir, "bad.json");
  writeFileSync(bad, "{}\n", { mode: 0o600 });
  chmodSync(bad, 0o600);
  assert.equal(readAuth(bad, "http://127.0.0.1:9").message, "invalid JSON: auth.json");
});

test("an existing auth parent keeps its mode", () => {
  const dir = tempDir();
  const parent = join(dir, "data");
  mkdirSync(parent, { mode: 0o755 });
  chmodSync(parent, 0o755);
  const file = join(parent, "auth.json");
  assert.equal(writeAuth(file, { registry: "http://127.0.0.1:9", name: "alice", token: "tok" }).ok, true);
  assert.equal(lstatSync(parent).mode & 0o777, 0o755);
  assert.equal(lstatSync(file).mode & 0o777, 0o600);
});

test("resolveServeDataDir returns an absolute path and does not create it", () => {
  const repo = repoRoot();
  const cwd = tempDir();
  assert.equal(resolveServeDataDir(cwd, {}, tempDir(), "var/lib").dataDir, join(cwd, "var", "lib"));
  assert.equal(
    resolveServeDataDir(cwd, { MANIFOLD_REGISTRY_DATA: "from-env" }, tempDir(), undefined).dataDir,
    join(cwd, "from-env")
  );
  const fallback = resolveServeDataDir(tempDir(), {}, join(repo, "registry", "bin"), undefined);
  assert.equal(fallback.dataDir, join(repo, "registry", "data"));
  assert.equal(resolveServeDataDir(tempDir(), {}, tempDir(), undefined).message, "repo root not found");
});

function capture() {
  const chunks = [];
  return {
    write(chunk) {
      chunks.push(String(chunk));
    },
    text() {
      return chunks.join("");
    }
  };
}

function jsonResponse({ status = 200, json, body, headers = {} }) {
  const payload = body ?? Buffer.from(JSON.stringify(json ?? {}));
  const headerMap = new Map(Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]));
  return {
    status,
    headers: { get(name) { return headerMap.get(name.toLowerCase()) ?? ""; } },
    async text() { return Buffer.isBuffer(payload) ? payload.toString("utf8") : String(payload); },
    async json() { return JSON.parse(await this.text()); },
    async arrayBuffer() {
      const buf = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    }
  };
}

test("formatListenLine prints the bound host, port, and url", () => {
  const line = formatListenLine({
    url: "http://127.0.0.1:9/",
    host: "127.0.0.1",
    port: 9,
    close() {}
  });
  assert.equal(line, '{"ok":true,"host":"127.0.0.1","port":9,"url":"http://127.0.0.1:9"}\n');
});

test("adduser and login talk only to the registry and login always writes the auth file", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    assert.equal(init.redirect, "error");
    assert.equal(init.signal instanceof AbortSignal, true);
    assert.equal(init.headers.authorization, undefined);
    if (url.endsWith("/v1/users")) {
      assert.equal(init.body, JSON.stringify({ name: "alice", password: "secret" }));
      return jsonResponse({ status: 201, json: { name: "alice" } });
    }
    return jsonResponse({ status: 200, json: { token: "tok", name: "alice" } });
  };
  const cwd = tempDir();
  const auth = join(cwd, "auth.json");
  const stdout = capture();
  const stderr = capture();
  const env = { MANIFOLD_REGISTRY_AUTH: auth };
  const added = await runCli({
    argv: ["node", "manifold-registry", "adduser", "--name", "alice", "--password", "secret", "--registry", "http://127.0.0.1:9"],
    env,
    cwd,
    scriptDir: cwd,
    fetch: fetchImpl,
    stdout,
    stderr
  });
  assert.equal(added, 0);
  assert.equal(stdout.text(), "");
  assert.equal(stderr.text(), "");
  const logged = await runCli({
    argv: ["node", "manifold-registry", "login", "--name", "alice", "--password", "secret", "--registry", "http://127.0.0.1:9/"],
    env,
    cwd,
    scriptDir: cwd,
    fetch: fetchImpl,
    stdout: capture(),
    stderr: capture()
  });
  assert.equal(logged, 0);
  assert.equal(JSON.parse(readFileSync(auth, "utf8")).registry, "http://127.0.0.1:9");
  const badStdout = capture();
  const badStderr = capture();
  const bad = await runCli({
    argv: ["node", "manifold-registry", "login", "--name", "alice", "--password", "secret", "--registry", "http://127.0.0.1:9"],
    env: { MANIFOLD_REGISTRY_AUTH: join(cwd, "other.json") },
    cwd,
    scriptDir: cwd,
    fetch: async () => jsonResponse({ status: 200, json: { token: "", name: "alice" } }),
    stdout: badStdout,
    stderr: badStderr
  });
  assert.equal(bad, 1);
  assert.equal(badStdout.text(), "");
  assert.equal(badStderr.text(), "bad login response\n");
  assert.equal(existsSync(join(cwd, "other.json")), false);
  assert.equal(stderr.text().includes("secret"), false);
});

test("search and view print the JSON object and encode the path", async () => {
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push({ url, init });
    if (url.includes("?")) return jsonResponse({ status: 200, json: { packages: [{ name: "citation-researcher" }] } });
    return jsonResponse({ status: 200, json: { name: "@manifold/hooks", version: "1.0.0" } });
  };
  const stdout = capture();
  const code = await runCli({
    argv: ["node", "bin", "search", "hello world", "--registry", "http://127.0.0.1:9"],
    env: {},
    cwd: tempDir(),
    scriptDir: tempDir(),
    fetch: fetchImpl,
    stdout,
    stderr: capture()
  });
  assert.equal(code, 0);
  assert.equal(stdout.text(), '{"packages":[{"name":"citation-researcher"}]}\n');
  assert.equal(seen[0].url, "http://127.0.0.1:9/v1/packages?q=hello%20world");
  assert.equal(seen[0].init.headers, undefined);
  const viewOut = capture();
  const viewed = await runCli({
    argv: ["node", "bin", "view", "@manifold/hooks@1.0.0+build.1", "--registry", "http://127.0.0.1:9"],
    env: {},
    cwd: tempDir(),
    scriptDir: tempDir(),
    fetch: fetchImpl,
    stdout: viewOut,
    stderr: capture()
  });
  assert.equal(viewed, 0);
  assert.equal(seen[1].url, "http://127.0.0.1:9/v1/packages/@manifold%2Fhooks/1.0.0%2Bbuild.1");
  assert.equal(viewOut.text(), '{"name":"@manifold/hooks","version":"1.0.0"}\n');
  const plain = await runCli({
    argv: ["node", "bin", "view", "citation-researcher", "--registry", "http://127.0.0.1:9"],
    env: {},
    cwd: tempDir(),
    scriptDir: tempDir(),
    fetch: fetchImpl,
    stdout: capture(),
    stderr: capture()
  });
  assert.equal(plain, 0);
  assert.equal(seen[2].url, "http://127.0.0.1:9/v1/packages/citation-researcher");
  const bad = capture();
  const failed = await runCli({
    argv: ["node", "bin", "search", "x", "--registry", "http://127.0.0.1:9"],
    env: {},
    cwd: tempDir(),
    scriptDir: tempDir(),
    fetch: async () => jsonResponse({ status: 200, json: { packages: "nope" } }),
    stdout: bad,
    stderr: capture()
  });
  assert.equal(failed, 1);
  assert.equal(bad.text(), "");
});

test("install downloads dist.tarball and does not invent @manifold-hooks", async () => {
  const seen = [];
  const gzip = Buffer.from("gzip-bytes");
  const integrity = `sha512-${createHash("sha512").update(gzip).digest("base64")}`;
  const fetchImpl = async (url) => {
    seen.push(url);
    if (url.endsWith("/latest")) {
      return jsonResponse({
        status: 200,
        json: {
          name: "@manifold/hooks",
          version: "1.0.0",
          dist: {
            integrity,
            tarball: "/v1/packages/@manifold%2Fhooks/-/hooks-1.0.0.tgz"
          }
        }
      });
    }
    return jsonResponse({
      status: 200,
      body: gzip,
      headers: { "content-type": "application/gzip" }
    });
  };
  const cwd = tempDir();
  const out = join(cwd, "out");
  const result = await runCli({
    argv: ["node", "bin", "install", "@manifold/hooks@latest", "--out", out, "--registry", "http://127.0.0.1:9"],
    env: {},
    cwd,
    scriptDir: cwd,
    fetch: fetchImpl,
    stdout: capture(),
    stderr: capture()
  });
  assert.equal(seen[0], "http://127.0.0.1:9/v1/packages/@manifold%2Fhooks/latest");
  assert.equal(seen[1], "http://127.0.0.1:9/v1/packages/@manifold%2Fhooks/-/hooks-1.0.0.tgz");
  assert.equal(seen.some((url) => url.includes("@manifold-hooks") || url.includes("%40manifold-hooks")), false);
  assert.notEqual(result, 0);
  const stderr = capture();
  const stdout = capture();
  const mismatch = await runCli({
    argv: ["node", "bin", "install", "citation-researcher@1.0.0", "--out", join(cwd, "missing"), "--registry", "http://127.0.0.1:9"],
    env: {},
    cwd,
    scriptDir: cwd,
    fetch: async (url) => {
      if (url.endsWith(".tgz")) {
        return jsonResponse({ status: 200, body: Buffer.from("other"), headers: { "content-type": "application/gzip" } });
      }
      return jsonResponse({
        status: 200,
        json: {
          name: "citation-researcher",
          version: "1.0.0",
          dist: { integrity, tarball: "/v1/packages/citation-researcher/-/citation-researcher-1.0.0.tgz" }
        }
      });
    },
    stdout,
    stderr
  });
  assert.equal(mismatch, 1);
  assert.equal(stdout.text(), "");
  assert.equal(stderr.text(), "integrity mismatch\n");
  assert.equal(existsSync(join(cwd, "missing")), false);
  let fetches = 0;
  const foreignErr = capture();
  const foreign = await runCli({
    argv: ["node", "bin", "install", "citation-researcher@1.0.0", "--out", join(cwd, "foreign"), "--registry", "http://127.0.0.1:9"],
    env: {},
    cwd,
    scriptDir: cwd,
    fetch: async (url) => {
      fetches += 1;
      assert.equal(url.startsWith("http://127.0.0.1:9/"), true);
      return jsonResponse({
        status: 200,
        json: {
          name: "citation-researcher",
          version: "1.0.0",
          dist: { integrity, tarball: "https://example.com/evil.tgz" }
        }
      });
    },
    stdout: capture(),
    stderr: foreignErr
  });
  assert.equal(foreign, 1);
  assert.equal(fetches, 1);
  assert.equal(foreignErr.text(), "bad version document\n");
  assert.equal(existsSync(join(cwd, "foreign")), false);
});

test("publish uses the auth token and surfaces the server error string", async () => {
  const cwd = tempDir();
  const auth = join(cwd, "auth.json");
  writeAuth(auth, { registry: "http://127.0.0.1:9", name: "alice", token: "tok" });
  chmodSync(auth, 0o644);
  const stderr = capture();
  const loose = await runCli({
    argv: ["node", "bin", "publish", "--registry", "http://127.0.0.1:9"],
    env: { MANIFOLD_REGISTRY_AUTH: auth },
    cwd,
    scriptDir: cwd,
    fetch: () => { throw new Error("token must not be sent"); },
    stdout: capture(),
    stderr
  });
  assert.equal(loose, 2);
  assert.equal(stderr.text(), "auth file mode\n");
  const httpErr = capture();
  const httpCode = await runCli({
    argv: ["node", "bin", "search", "x", "--registry", "http://127.0.0.1:9"],
    env: {},
    cwd,
    scriptDir: cwd,
    fetch: async () => jsonResponse({ status: 404, json: { error: "package not found" } }),
    stdout: capture(),
    stderr: httpErr
  });
  assert.equal(httpCode, 1);
  assert.equal(httpErr.text(), "package not found\n");
  const timedErr = capture();
  const timed = await runCli({
    argv: ["node", "bin", "search", "x", "--registry", "http://127.0.0.1:9"],
    env: {},
    cwd,
    scriptDir: cwd,
    fetch: async () => { throw Object.assign(new Error("slow"), { name: "TimeoutError" }); },
    stdout: capture(),
    stderr: timedErr
  });
  assert.equal(timed, 1);
  assert.equal(timedErr.text(), "request timed out\n");
});

test("install without a version does not fetch", async () => {
  const stdout = capture();
  const stderr = capture();
  const code = await runCli({
    argv: ["node", "bin", "install", "citation-researcher", "--out", "dest"],
    env: {},
    cwd: tempDir(),
    scriptDir: tempDir(),
    fetch: () => { throw new Error("fetch should not be called"); },
    stdout,
    stderr
  });
  assert.equal(code, 2);
  assert.equal(stdout.text(), "");
  assert.equal(stderr.text(), "version is required\n");
});

function binPath() {
  return join(repoRoot(), "registry", "bin", "manifold-registry");
}

function spawnEnv(extra = {}) {
  return {
    PATH: process.env.PATH ?? "",
    HOME: process.env.HOME ?? tmpdir(),
    TMPDIR: process.env.TMPDIR ?? tmpdir(),
    ...extra
  };
}

function runBin(args, { cwd, env } = {}) {
  return new Promise((resolveRun, reject) => {
    const child = spawn(process.execPath, [binPath(), ...args], {
      cwd: cwd ?? repoRoot(),
      env: spawnEnv(env),
      stdio: ["ignore", "pipe", "pipe"]
    });
    const out = [];
    const err = [];
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`timed out: ${args.join(" ")}`));
    }, 20000);
    child.stdout.on("data", (chunk) => out.push(chunk));
    child.stderr.on("data", (chunk) => err.push(chunk));
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolveRun({
        code,
        stdout: Buffer.concat(out).toString("utf8"),
        stderr: Buffer.concat(err).toString("utf8")
      });
    });
  });
}

function readLine(stream, ms) {
  return new Promise((resolveLine, reject) => {
    let buf = "";
    const timer = setTimeout(() => reject(new Error("timed out waiting for listen line")), ms);
    function onData(chunk) {
      buf += chunk.toString("utf8");
      const nl = buf.indexOf("\n");
      if (nl !== -1) {
        clearTimeout(timer);
        stream.off("data", onData);
        resolveLine(buf.slice(0, nl + 1));
      }
    }
    stream.on("data", onData);
  });
}

function tarballFilename(name, version) {
  const base = name.includes("/") ? name.slice(name.lastIndexOf("/") + 1) : name;
  return `${base}-${version}.tgz`;
}

function encodeName(name) {
  return name.replaceAll("/", "%2F");
}

function tarballPath(name, version) {
  return `/v1/packages/${encodeName(name)}/-/${encodeURIComponent(tarballFilename(name, version))}`;
}

function versionDocument(json) {
  const doc = {
    name: json.name,
    version: json.version,
    description: json.description,
    author: json.author,
    license: json.license,
    keywords: json.keywords,
    readme: json.readme,
    agent: json.agent
  };
  if (json.agent === true) doc.manifest = json.manifest;
  doc.created = "2026-12-14T00:00:00.000Z";
  doc.dist = {
    integrity: json.dist.integrity,
    tarball: tarballPath(json.name, json.version)
  };
  return doc;
}

function latestRow(pkg) {
  const rows = [...pkg.versions.values()];
  rows.sort((left, right) => (left.doc.version < right.doc.version ? 1 : left.doc.version > right.doc.version ? -1 : 0));
  return rows[0];
}

function startFake() {
  const users = new Map();
  const tokens = new Map();
  const packages = new Map();
  const requests = [];
  const server = createServer(async (req, res) => {
    const raw = req.url ?? "/";
    const qIndex = raw.indexOf("?");
    const path = qIndex === -1 ? raw : raw.slice(0, qIndex);
    const query = qIndex === -1 ? "" : raw.slice(qIndex + 1);
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    requests.push({
      method: req.method,
      url: raw,
      hasAuthorization: typeof req.headers.authorization === "string" && req.headers.authorization.startsWith("Bearer ")
    });
    const parts = path.split("/").filter((part) => part !== "");
    function send(status, value, type = "application/json; charset=utf-8") {
      const payload = Buffer.isBuffer(value) ? value : Buffer.from(JSON.stringify(value));
      res.writeHead(status, { "content-type": type, "content-length": String(payload.length) });
      res.end(payload);
    }
    try {
      if (req.method === "POST" && path === "/v1/users") {
        const json = JSON.parse(body.toString("utf8"));
        if (users.has(json.name)) return send(409, { error: "user exists" });
        users.set(json.name, json.password);
        return send(201, { name: json.name });
      }
      if (req.method === "POST" && path === "/v1/login") {
        const json = JSON.parse(body.toString("utf8"));
        if (users.get(json.name) !== json.password) return send(401, { error: "invalid login" });
        const token = `${json.name}-${"x".repeat(40)}`.slice(0, 43);
        tokens.set(token, json.name);
        return send(200, { token, name: json.name });
      }
      if (req.method === "PUT" && parts[0] === "v1" && parts[1] === "packages" && parts.length === 3) {
        const name = decodeURIComponent(parts[2]);
        const header = req.headers.authorization ?? "";
        const user = tokens.get(header.startsWith("Bearer ") ? header.slice("Bearer ".length) : "");
        if (!user) return send(401, { error: "authentication required" });
        const json = JSON.parse(body.toString("utf8"));
        if (json.name !== name) return send(400, { error: "name mismatch" });
        const gzip = Buffer.from(json.dist.tarball, "base64");
        const actual = `sha512-${createHash("sha512").update(gzip).digest("base64")}`;
        if (actual !== json.dist.integrity) return send(400, { error: "integrity mismatch" });
        let pkg = packages.get(name);
        if (!pkg) {
          pkg = { owner: user, versions: new Map(), updated: "2026-12-14T00:00:00.000Z" };
          packages.set(name, pkg);
        }
        if (pkg.owner !== user) return send(403, { error: "not the owner" });
        if (pkg.versions.has(json.version)) return send(409, { error: "version exists" });
        const doc = versionDocument(json);
        pkg.versions.set(json.version, { doc, gzip });
        return send(201, doc);
      }
      if (req.method === "GET" && parts[0] === "v1" && parts[1] === "packages" && parts.length === 2) {
        const q = (new URLSearchParams(query).get("q") ?? "").toLowerCase();
        const list = [];
        for (const [name, pkg] of packages) {
          const doc = latestRow(pkg).doc;
          const hay = [name, doc.description, ...(doc.keywords ?? [])].join("\n").toLowerCase();
          if (q !== "" && !hay.includes(q)) continue;
          list.push({
            name,
            description: doc.description,
            version: doc.version,
            keywords: doc.keywords,
            updated: pkg.updated
          });
        }
        return send(200, { packages: list });
      }
      if (req.method === "GET" && parts[0] === "v1" && parts[1] === "packages" && parts.length === 3) {
        const name = decodeURIComponent(parts[2]);
        const pkg = packages.get(name);
        if (!pkg) return send(404, { error: "package not found" });
        const doc = latestRow(pkg).doc;
        return send(200, { name, latest: doc.version, versions: [...pkg.versions.keys()], document: doc });
      }
      if (req.method === "GET" && parts[0] === "v1" && parts[1] === "packages" && parts.length === 4 && parts[3] !== "-") {
        const name = decodeURIComponent(parts[2]);
        const version = decodeURIComponent(parts[3]);
        const pkg = packages.get(name);
        if (!pkg) return send(404, { error: "package not found" });
        const key = version === "latest" ? latestRow(pkg).doc.version : version;
        const row = pkg.versions.get(key);
        if (!row) return send(404, { error: "version not found" });
        return send(200, row.doc);
      }
      if (req.method === "GET" && parts.length === 5 && parts[3] === "-") {
        const name = decodeURIComponent(parts[2]);
        const filename = decodeURIComponent(parts[4]);
        const pkg = packages.get(name);
        if (!pkg) return send(404, { error: "tarball not found" });
        for (const row of pkg.versions.values()) {
          if (tarballFilename(name, row.doc.version) === filename) {
            return send(200, row.gzip, "application/gzip");
          }
        }
        return send(404, { error: "tarball not found" });
      }
      return send(404, { error: "not found" });
    } catch {
      return send(400, { error: "invalid json" });
    }
  });
  return new Promise((resolveListen) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolveListen({
        url: `http://127.0.0.1:${port}`,
        requests,
        close() {
          return new Promise((done) => server.close(() => done()));
        }
      });
    });
  });
}

test("the bin is an executable node script", () => {
  const text = readFileSync(binPath(), "utf8");
  assert.equal(text.startsWith("#!/usr/bin/env node\n"), true);
  assert.equal(lstatSync(binPath()).mode & 0o111, 0o111);
});

test("argv failures exit 2 with empty stdout", async () => {
  const cwd = tempDir();
  const cases = [
    [],
    ["nope"],
    ["serve", "--port=4873"],
    ["install", "citation-researcher", "--out", join(cwd, "out")],
    ["install", "@manifold/hooks", "--out", join(cwd, "out")]
  ];
  for (const args of cases) {
    const result = await runBin(args, { cwd });
    assert.equal(result.code, 2, args.join(" "));
    assert.equal(result.stdout, "", args.join(" "));
    assert.equal(result.stderr.endsWith("\n"), true);
    assert.equal(result.stderr.slice(0, -1).includes("\n"), false);
  }
});

test("publish, search, view, and install against the fake registry", async () => {
  const fake = await startFake();
  const cwd = tempDir();
  const auth = join(cwd, "auth.json");
  const repo = repoRoot();
  try {
    const env = { MANIFOLD_REGISTRY_AUTH: auth };
    const added = await runBin(
      ["adduser", "--name", "alice", "--password", "secret", "--registry", fake.url],
      { cwd, env }
    );
    assert.equal(added.code, 0);
    assert.equal(added.stdout, "");
    assert.equal(added.stderr, "");
    const logged = await runBin(
      ["login", "--name", "alice", "--password", "secret", "--registry", fake.url],
      { cwd, env }
    );
    assert.equal(logged.code, 0);
    assert.equal(logged.stdout, "");
    assert.equal(logged.stderr.includes("secret"), false);
    assert.equal(lstatSync(auth).mode & 0o777, 0o600);
    assert.equal(JSON.parse(readFileSync(auth, "utf8")).registry, fake.url);
    const agent = await runBin(
      ["publish", join(repo, "citation-researcher"), "--registry", fake.url],
      { cwd, env }
    );
    assert.equal(agent.code, 0, agent.stderr);
    assert.equal(agent.stdout, "");
    const hooks = await runBin(["publish", join(repo, "hooks"), "--registry", fake.url], { cwd, env });
    assert.equal(hooks.code, 0, hooks.stderr);
    assert.equal(hooks.stdout, "");
    const putUrls = fake.requests.filter((request) => request.method === "PUT").map((request) => request.url);
    assert.equal(putUrls.includes("/v1/packages/citation-researcher"), true);
    assert.equal(putUrls.includes("/v1/packages/@manifold%2Fhooks"), true);
    assert.equal(putUrls.some((url) => url.includes("%40manifold")), false);
    assert.equal(fake.requests.filter((request) => request.method === "PUT").every((request) => request.hasAuthorization), true);
    const found = await runBin(["search", "agent", "--registry", fake.url], { cwd, env });
    assert.equal(found.code, 0, found.stderr);
    const agentNames = JSON.parse(found.stdout).packages.map((item) => item.name);
    assert.equal(agentNames.includes("citation-researcher"), true);
    const hooksFound = await runBin(["search", "hooks", "--registry", fake.url], { cwd, env });
    assert.equal(hooksFound.code, 0, hooksFound.stderr);
    const hooksNames = JSON.parse(hooksFound.stdout).packages.map((item) => item.name);
    assert.equal(hooksNames.includes("@manifold/hooks"), true);
    const viewed = await runBin(["view", "@manifold/hooks@1.0.0", "--registry", fake.url], { cwd, env });
    assert.equal(viewed.code, 0, viewed.stderr);
    const hooksDoc = JSON.parse(viewed.stdout);
    assert.equal(hooksDoc.name, "@manifold/hooks");
    assert.equal(hooksDoc.dist.tarball, "/v1/packages/@manifold%2Fhooks/-/hooks-1.0.0.tgz");
    assert.equal("manifest" in hooksDoc, false);
    const out = join(cwd, "installed");
    const installed = await runBin(
      ["install", "citation-researcher@1.0.0", "--out", out, "--registry", fake.url],
      { cwd, env }
    );
    assert.equal(installed.code, 0, installed.stderr);
    assert.equal(installed.stdout, "");
    assert.deepEqual(
      readFileSync(join(out, "manifest.json")),
      readFileSync(join(repo, "citation-researcher", "manifest.json"))
    );
    const hooksOut = join(cwd, "hooks-out");
    const hooksInstall = await runBin(
      ["install", "@manifold/hooks@1.0.0", "--out", hooksOut, "--registry", fake.url],
      { cwd, env }
    );
    assert.equal(hooksInstall.code, 0, hooksInstall.stderr);
    const downloads = fake.requests.filter((request) => request.method === "GET" && request.url.includes("/-/"));
    assert.equal(downloads.some((request) => request.url === "/v1/packages/@manifold%2Fhooks/-/hooks-1.0.0.tgz"), true);
    assert.equal(downloads.some((request) => request.url.includes("@manifold-hooks") || request.url.includes("%40manifold-hooks")), false);
    const again = await runBin(
      ["install", "citation-researcher@1.0.0", "--out", out, "--registry", fake.url],
      { cwd, env }
    );
    assert.equal(again.code, 2);
    assert.equal(again.stdout, "");
    assert.equal(again.stderr, "out is not empty\n");
    const repeat = await runBin(
      ["publish", join(repo, "citation-researcher"), "--registry", fake.url],
      { cwd, env }
    );
    assert.equal(repeat.code, 1);
    assert.equal(repeat.stdout, "");
    assert.equal(repeat.stderr, "version exists\n");
    const bob = await runBin(
      ["adduser", "--name", "bob", "--password", "secret", "--registry", fake.url],
      { cwd, env }
    );
    assert.equal(bob.code, 0);
    assert.equal((await runBin(
      ["login", "--name", "bob", "--password", "secret", "--registry", fake.url],
      { cwd, env }
    )).code, 0);
    const next = tempDir();
    writeFileSync(join(next, "manifest.json"), JSON.stringify({
      name: "citation-researcher",
      version: "1.0.1",
      description: "Answer a question with citation-backed findings.",
      author: "manifold",
      license: "MIT"
    }));
    const owned = await runBin(["publish", next, "--registry", fake.url], { cwd, env });
    assert.equal(owned.code, 1);
    assert.equal(owned.stdout, "");
    assert.equal(owned.stderr, "not the owner\n");
    assert.equal(owned.stderr.includes("secret"), false);
  } finally {
    await fake.close();
  }
});

test("publish --token does not read the auth file", async () => {
  const fake = await startFake();
  const cwd = tempDir();
  const auth = join(cwd, "auth.json");
  const dir = tempDir();
  writeFileSync(join(dir, "package.json"), JSON.stringify({
    name: "sample-lib",
    version: "1.0.0",
    license: "MIT"
  }));
  try {
    assert.equal((await runBin(
      ["adduser", "--name", "alice", "--password", "secret", "--registry", fake.url],
      { cwd }
    )).code, 0);
    assert.equal((await runBin(
      ["login", "--name", "alice", "--password", "secret", "--registry", fake.url],
      { cwd, env: { MANIFOLD_REGISTRY_AUTH: auth } }
    )).code, 0);
    const token = JSON.parse(readFileSync(auth, "utf8")).token;
    rmSync(auth);
    const published = await runBin(
      ["publish", dir, "--registry", fake.url, "--token", token],
      { cwd }
    );
    assert.equal(published.code, 0, published.stderr);
    assert.equal(published.stdout, "");
    assert.equal(existsSync(auth), false);
  } finally {
    await fake.close();
  }
});

test("a loose auth file is not sent", async () => {
  const fake = await startFake();
  const cwd = tempDir();
  const auth = join(cwd, "auth.json");
  try {
    writeFileSync(auth, `${JSON.stringify({ registry: fake.url, name: "alice", token: "tok" }, null, 2)}\n`, { mode: 0o644 });
    chmodSync(auth, 0o644);
    const result = await runBin(["publish", cwd, "--registry", fake.url], {
      cwd,
      env: { MANIFOLD_REGISTRY_AUTH: auth }
    });
    assert.equal(result.code, 2);
    assert.equal(result.stdout, "");
    assert.equal(result.stderr, "auth file mode\n");
    assert.equal(fake.requests.some((request) => request.method === "PUT"), false);
  } finally {
    await fake.close();
  }
});

test("install rejects an integrity mismatch and leaves --out missing", async () => {
  const integrity = `sha512-${createHash("sha512").update("other").digest("base64")}`;
  const server = createServer((req, res) => {
    if ((req.url ?? "").endsWith("/1.0.0")) {
      res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({
        name: "citation-researcher",
        version: "1.0.0",
        dist: {
          integrity,
          tarball: "/v1/packages/citation-researcher/-/citation-researcher-1.0.0.tgz"
        }
      }));
      return;
    }
    res.writeHead(200, { "content-type": "application/gzip" });
    res.end(Buffer.from("not-those-bytes"));
  });
  const url = await new Promise((resolveListen) => {
    server.listen(0, "127.0.0.1", () => resolveListen(`http://127.0.0.1:${server.address().port}`));
  });
  const cwd = tempDir();
  const out = join(cwd, "out");
  try {
    const result = await runBin(
      ["install", "citation-researcher@1.0.0", "--out", out, "--registry", url],
      { cwd }
    );
    assert.equal(result.code, 1);
    assert.equal(result.stdout, "");
    assert.equal(result.stderr, "integrity mismatch\n");
    assert.equal(existsSync(out), false);
  } finally {
    await new Promise((done) => server.close(() => done()));
  }
});

test("serve prints the listen line when server.js exports listen", async (t) => {
  let serverMod;
  try {
    serverMod = await import("../src/server.js");
  } catch {
    t.skip("registry/src/server.js is not implemented yet");
    return;
  }
  if (typeof serverMod.listen !== "function") {
    t.skip("listen is not exported yet");
    return;
  }
  const data = tempDir();
  const child = spawn(process.execPath, [binPath(), "serve", "--data", data, "--host", "127.0.0.1", "--port", "0"], {
    env: spawnEnv(),
    stdio: ["ignore", "pipe", "pipe"]
  });
  try {
    const line = await readLine(child.stdout, 5000);
    const parsed = JSON.parse(line);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.host, "127.0.0.1");
    assert.equal(parsed.url, `http://127.0.0.1:${parsed.port}`);
    const response = await fetch(`${parsed.url}/v1/users`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "alice", password: "test-password" })
    });
    assert.equal(response.status, 201);
  } finally {
    child.kill("SIGTERM");
    await new Promise((resolveClose) => child.on("close", resolveClose));
  }
});

test("serve stays up when flags precede the command", async () => {
  const data = tempDir();
  const child = spawn(process.execPath, [binPath(), "--port", "0", "--data", data, "serve"], {
    env: spawnEnv(),
    stdio: ["ignore", "pipe", "pipe"]
  });
  try {
    const line = await readLine(child.stdout, 5000);
    const parsed = JSON.parse(line);
    assert.equal(parsed.ok, true);
    assert.equal(child.exitCode, null);
    const response = await fetch(`${parsed.url}/v1/packages`);
    assert.equal(response.status, 200);
  } finally {
    child.kill("SIGTERM");
    await new Promise((resolveClose) => child.on("close", resolveClose));
  }
});
