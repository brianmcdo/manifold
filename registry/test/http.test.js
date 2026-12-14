import { EventEmitter } from "node:events";
import { existsSync, lstatSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { RegistryError } from "../src/errors.js";
import { createUser, loginUser } from "../src/auth.js";
import { openDatabase } from "../src/db.js";
import { listen, resolveDataDir } from "../src/server.js";
import {
  getVersionDocument,
  publishGzip,
  publishPackage,
  readPackagePage,
} from "../src/store.js";
import { packUstar, sha512Hex, sriSha512, tarballFilePath } from "../src/tarball.js";
import { handleApi, splitRawUrl } from "../src/http.js";

function repoRoot() {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 8; i += 1) {
    if (existsSync(path.join(dir, "citation-researcher", "manifest.json"))
      && existsSync(path.join(dir, "hooks", "package.json"))) {
      return dir;
    }
    dir = path.dirname(dir);
  }
  throw new Error("fixtures not found");
}

function tempDir() {
  return mkdtempSync(path.join(os.tmpdir(), "manifold-registry-"));
}

async function start() {
  const dataDir = tempDir();
  const running = await listen({
    dataDir,
    host: "127.0.0.1",
    port: 0,
    handleWeb: () => false,
  });
  return { ...running, dataDir };
}

async function jsonRequest(url, { method = "GET", token, body } = {}) {
  const headers = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (token) headers.authorization = `Bearer ${token}`;
  const response = await fetch(url, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  return {
    status: response.status,
    headers: response.headers,
    text,
    json: text.length === 0 ? null : JSON.parse(text),
  };
}

function publishBody(name, version, extra, gzipBytes) {
  return {
    name,
    version,
    description: extra.description,
    author: extra.author,
    license: extra.license,
    keywords: extra.keywords,
    readme: extra.readme,
    agent: extra.agent,
    ...(extra.agent ? { manifest: extra.manifest } : {}),
    dist: {
      integrity: sriSha512(gzipBytes),
      tarball: gzipBytes.toString("base64"),
    },
  };
}

test("resolveDataDir uses the explicit path, then the environment, then registry/data", () => {
  const previous = process.env.MANIFOLD_REGISTRY_DATA;
  try {
    process.env.MANIFOLD_REGISTRY_DATA = path.join(os.tmpdir(), "from-env");
    assert.equal(resolveDataDir(path.join(os.tmpdir(), "explicit")), path.resolve(os.tmpdir(), "explicit"));
    assert.equal(resolveDataDir(""), path.resolve(os.tmpdir(), "from-env"));
    delete process.env.MANIFOLD_REGISTRY_DATA;
    const expected = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "data");
    assert.equal(resolveDataDir(undefined), expected);
  } finally {
    if (previous === undefined) delete process.env.MANIFOLD_REGISTRY_DATA;
    else process.env.MANIFOLD_REGISTRY_DATA = previous;
  }
});

test("publishPackage accepts an empty library author and rejects an empty agent author", () => {
  const dataDir = tempDir();
  const db = openDatabase(dataDir);
  try {
    createUser(db, { name: "manifold", password: "test-password" });
    const user = loginUser(db, { name: "manifold", password: "test-password" });
    const authUser = { id: 1, name: "manifold" };
    assert.throws(
      () => publishPackage(db, dataDir, authUser, "tiny-agent", {
        name: "tiny-agent",
        version: "1.0.0",
        description: "An agent",
        author: "",
        license: "MIT",
        keywords: ["agent"],
        readme: "",
        agent: true,
        manifest: { name: "tiny-agent", version: "1.0.0" },
        dist: { integrity: "x", tarball: "y" },
      }),
      (err) => err instanceof RegistryError && err.status === 400 && err.message === "invalid field author",
    );
    assert.throws(
      () => publishPackage(db, dataDir, authUser, "tiny-lib", {
        extra: true,
        name: "tiny-lib",
      }),
      (err) => err.status === 400 && err.message === "unknown field extra",
    );
    assert.throws(
      () => publishPackage(db, dataDir, authUser, "tiny-lib", {
        name: "tiny-lib",
        version: "1.0.0",
        description: "bad\ntext",
        author: "",
        license: "MIT",
        keywords: [],
        readme: "",
        agent: false,
        dist: { integrity: "x", tarball: "yyyy" },
      }),
      (err) => err.status === 400 && err.message === "invalid field description",
    );
    const pkg = { name: "tiny-lib", version: "1.0.0", license: "MIT" };
    const gzipBytes = packUstar([
      { name: "package.json", bytes: Buffer.from(`${JSON.stringify(pkg)}\n`) },
    ]);
    const published = publishGzip(db, dataDir, user.token, gzipBytes);
    assert.deepEqual(published, { status: 201, name: "tiny-lib", version: "1.0.0" });
    const doc = getVersionDocument(db, "tiny-lib", "1.0.0");
    assert.equal(doc.author, "");
    assert.equal(doc.description, "");
    assert.deepEqual(doc.keywords, []);
    assert.equal(doc.agent, false);
    assert.equal(Object.hasOwn(doc, "manifest"), false);
    const agentPkg = { name: "tiny-agent", version: "1.0.0" };
    const manifest = {
      name: "tiny-agent",
      version: "1.0.0",
      description: "An agent",
      author: "manifold",
      license: "MIT",
    };
    const agentGzip = packUstar([
      { name: "manifest.json", bytes: Buffer.from(`${JSON.stringify(manifest)}\n`) },
      { name: "package.json", bytes: Buffer.from(`${JSON.stringify(agentPkg)}\n`) },
    ]);
    const agent = publishGzip(db, dataDir, user.token, agentGzip);
    assert.equal(agent.status, 201);
    assert.deepEqual(getVersionDocument(db, "tiny-agent", "1.0.0").keywords, ["agent"]);
    const authorObject = packUstar([
      { name: "package.json", bytes: Buffer.from(`${JSON.stringify({
        name: "ada-lib",
        version: "1.0.0",
        author: { name: "Ada" },
      })}\n`) },
    ]);
    assert.deepEqual(publishGzip(db, dataDir, user.token, authorObject), {
      status: 201,
      name: "ada-lib",
      version: "1.0.0",
    });
    assert.equal(getVersionDocument(db, "ada-lib", "1.0.0").author, "Ada");
    const page = readPackagePage(db, "tiny-lib");
    assert.equal(page.status, 200);
    assert.equal(page.doc.version, "1.0.0");
    assert.deepEqual(page.versions, ["1.0.0"]);
    assert.deepEqual(readPackagePage(db, "missing"), { status: 404, error: "package not found" });
    assert.deepEqual(readPackagePage(db, "tiny-lib", "1.0.0-01"), { status: 400, error: "invalid version" });
    assert.deepEqual(readPackagePage(db, "tiny-lib", "9.9.9"), { status: 404, error: "version not found" });
    const first = publishGzip(db, dataDir, user.token, packUstar([
      { name: "package.json", bytes: Buffer.from(`${JSON.stringify({ name: "build-lib", version: "1.0.0+aaa" })}\n`) },
    ]));
    assert.equal(first.status, 201);
    const second = publishGzip(db, dataDir, user.token, packUstar([
      { name: "package.json", bytes: Buffer.from(`${JSON.stringify({ name: "build-lib", version: "1.0.0+bbb" })}\n`) },
    ]));
    assert.equal(second.status, 201);
    const listed = readPackagePage(db, "build-lib");
    assert.equal(listed.doc.version, "1.0.0+aaa");
    assert.deepEqual(listed.versions, ["1.0.0+bbb", "1.0.0+aaa"]);
    assert.equal(listed.doc.dist.tarball.includes("%2B"), true);
    const kindGzip = packUstar([{
      name: "manifest.json",
      bytes: Buffer.from(`${JSON.stringify({
        name: "tiny-lib",
        version: "1.1.0",
        description: "Now an agent",
        author: "manifold",
        license: "MIT",
      })}\n`),
    }]);
    assert.deepEqual(publishGzip(db, dataDir, user.token, kindGzip), {
      status: 409,
      error: "package kind mismatch",
    });
    const repeatAgent = packUstar([{
      name: "manifest.json",
      bytes: Buffer.from(`${JSON.stringify({
        name: "tiny-lib",
        version: "1.0.0",
        description: "Now an agent",
        author: "manifold",
        license: "MIT",
      })}\n`),
    }]);
    assert.deepEqual(publishGzip(db, dataDir, user.token, repeatAgent), {
      status: 409,
      error: "version exists",
    });
  } finally {
    db.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test("publish stores bytes when a stale partial and a tarball symlink are present", () => {
  const dataDir = tempDir();
  const db = openDatabase(dataDir);
  try {
    createUser(db, { name: "manifold", password: "test-password" });
    const user = loginUser(db, { name: "manifold", password: "test-password" });
    const gzipBytes = packUstar([{
      name: "package.json",
      bytes: Buffer.from(`${JSON.stringify({ name: "link-lib", version: "1.0.0", license: "MIT" })}\n`),
    }]);
    const finalPath = tarballFilePath(dataDir, sha512Hex(gzipBytes));
    const decoy = path.join(dataDir, "decoy");
    writeFileSync(decoy, "not-the-tarball");
    symlinkSync(decoy, finalPath);
    writeFileSync(`${finalPath}.partial`, "stale");
    assert.deepEqual(publishGzip(db, dataDir, user.token, gzipBytes), {
      status: 201,
      name: "link-lib",
      version: "1.0.0",
    });
    assert.equal(lstatSync(finalPath).isSymbolicLink(), false);
    assert.equal(readFileSync(finalPath).equals(gzipBytes), true);
    assert.equal(readFileSync(decoy).toString("utf8"), "not-the-tarball");
  } finally {
    db.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test("the HTTP API publishes, searches, downloads, and rejects", async () => {
  const root = repoRoot();
  const running = await start();
  try {
    assert.match(running.url, /^http:\/\/127\.0\.0\.1:\d+$/);
    assert.equal(running.host, "127.0.0.1");
    assert.equal(typeof running.port, "number");
    const created = await jsonRequest(`${running.url}/v1/users`, {
      method: "POST",
      body: { name: "manifold", password: "test-password" },
    });
    assert.equal(created.status, 201);
    assert.deepEqual(created.json, { name: "manifold" });
    const loggedIn = await jsonRequest(`${running.url}/v1/login`, {
      method: "POST",
      body: { name: "manifold", password: "test-password" },
    });
    assert.equal(loggedIn.status, 200);
    assert.equal(loggedIn.json.token.length, 43);
    assert.equal(loggedIn.json.name, "manifold");
    const me = await jsonRequest(`${running.url}/v1/me`, { token: loggedIn.json.token });
    assert.deepEqual(me.json, { name: "manifold" });

    const manifestBytes = readFileSync(path.join(root, "citation-researcher", "manifest.json"));
    const packageBytes = readFileSync(path.join(root, "citation-researcher", "package.json"));
    const manifest = JSON.parse(manifestBytes.toString("utf8"));
    const readme = "# Citation researcher\n";
    const agentGzip = packUstar([
      { name: "manifest.json", bytes: manifestBytes },
      { name: "package.json", bytes: packageBytes },
      { name: "README.md", bytes: Buffer.from(readme) },
    ]);
    const agentBody = publishBody("citation-researcher", "1.0.0", {
      description: "Answer a question with citation-backed findings.",
      author: "manifold",
      license: "MIT",
      keywords: ["agent"],
      readme,
      agent: true,
      manifest,
    }, agentGzip);
    const agent = await jsonRequest(`${running.url}/v1/packages/citation-researcher`, {
      method: "PUT",
      token: loggedIn.json.token,
      body: agentBody,
    });
    assert.equal(agent.status, 201);
    assert.equal(agent.json.agent, true);
    assert.equal(agent.json.manifest.model.id, "gpt-4o-mini");
    assert.equal(agent.json.dist.tarball, "/v1/packages/citation-researcher/-/citation-researcher-1.0.0.tgz");
    assert.deepEqual(Object.keys(agent.json.dist), ["integrity", "tarball"]);
    assert.equal(agent.json.dist.tarball.includes("sha512-"), false);

    const hooksPackage = readFileSync(path.join(root, "hooks", "package.json"));
    const hooksJson = JSON.parse(hooksPackage.toString("utf8"));
    const hooksReadme = readFileSync(path.join(root, "hooks", "README.md"));
    const hooksGzip = packUstar([
      { name: "package.json", bytes: hooksPackage },
      { name: "README.md", bytes: hooksReadme },
    ]);
    const hooks = await jsonRequest(`${running.url}/v1/packages/@manifold%2Fhooks`, {
      method: "PUT",
      token: loggedIn.json.token,
      body: publishBody("@manifold/hooks", "1.0.0", {
        description: hooksJson.description,
        author: "manifold",
        license: "MIT",
        keywords: ["hooks"],
        readme: hooksReadme.toString("utf8"),
        agent: false,
      }, hooksGzip),
    });
    assert.equal(hooks.status, 201);
    assert.equal(hooks.json.agent, false);
    assert.equal(Object.hasOwn(hooks.json, "manifest"), false);
    assert.equal(hooks.json.dist.tarball, "/v1/packages/@manifold%2Fhooks/-/hooks-1.0.0.tgz");
    assert.equal(splitRawUrl("/v1/packages/@manifold%2Fhooks").segments[3], "@manifold%2Fhooks");

    const all = await jsonRequest(`${running.url}/v1/packages?q=`);
    assert.deepEqual(all.json.packages.map((item) => item.name).sort(), ["@manifold/hooks", "citation-researcher"]);
    const citation = await jsonRequest(`${running.url}/v1/packages?q=citation`);
    assert.deepEqual(citation.json.packages.map((item) => item.name), ["citation-researcher"]);
    const byHooks = await jsonRequest(`${running.url}/v1/packages?q=hooks`);
    assert.deepEqual(byHooks.json.packages.map((item) => item.name), ["@manifold/hooks"]);
    const model = await jsonRequest(`${running.url}/v1/packages?q=gpt-4o-mini`);
    assert.deepEqual(model.json, { packages: [] });

    for (const doc of [agent.json, hooks.json]) {
      const downloaded = await fetch(running.url + doc.dist.tarball);
      assert.equal(downloaded.status, 200);
      assert.equal(downloaded.headers.get("content-type"), "application/gzip");
      const bytes = Buffer.from(await downloaded.arrayBuffer());
      assert.equal(sriSha512(bytes), doc.dist.integrity);
    }

    const repeat = await jsonRequest(`${running.url}/v1/packages/citation-researcher`, {
      method: "PUT",
      token: loggedIn.json.token,
      body: agentBody,
    });
    assert.equal(repeat.status, 409);
    assert.deepEqual(repeat.json, { error: "version exists" });

    const other = await jsonRequest(`${running.url}/v1/users`, {
      method: "POST",
      body: { name: "other", password: "test-password" },
    });
    assert.equal(other.status, 201);
    const otherLogin = await jsonRequest(`${running.url}/v1/login`, {
      method: "POST",
      body: { name: "other", password: "test-password" },
    });
    const nextManifest = { ...manifest, version: "1.0.1" };
    const nextPackage = { ...JSON.parse(packageBytes.toString("utf8")), version: "1.0.1" };
    const nextGzip = packUstar([
      { name: "manifest.json", bytes: Buffer.from(`${JSON.stringify(nextManifest)}\n`) },
      { name: "package.json", bytes: Buffer.from(`${JSON.stringify(nextPackage)}\n`) },
      { name: "README.md", bytes: Buffer.from(readme) },
    ]);
    const owned = await jsonRequest(`${running.url}/v1/packages/citation-researcher`, {
      method: "PUT",
      token: otherLogin.json.token,
      body: publishBody("citation-researcher", "1.0.1", {
        description: "Answer a question with citation-backed findings.",
        author: "manifold",
        license: "MIT",
        keywords: ["agent"],
        readme,
        agent: true,
        manifest: nextManifest,
      }, nextGzip),
    });
    assert.equal(owned.status, 403);
    assert.deepEqual(owned.json, { error: "not the owner" });

    const mismatch = await jsonRequest(`${running.url}/v1/packages/citation-researcher`, {
      method: "PUT",
      token: loggedIn.json.token,
      body: {
        ...agentBody,
        dist: { ...agentBody.dist, integrity: sriSha512(Buffer.from("different")) },
      },
    });
    assert.equal(mismatch.status, 400);
    assert.deepEqual(mismatch.json, { error: "integrity mismatch" });

    const escape = gzipEntry({ name: "../escape" });
    const escaped = await jsonRequest(`${running.url}/v1/packages/citation-researcher`, {
      method: "PUT",
      token: loggedIn.json.token,
      body: publishBody("citation-researcher", "1.0.2", {
        description: "Answer a question with citation-backed findings.",
        author: "manifold",
        license: "MIT",
        keywords: ["agent"],
        readme: "",
        agent: true,
        manifest,
      }, escape),
    });
    assert.equal(escaped.status, 400);
    assert.deepEqual(escaped.json, { error: "unsafe tarball entry" });

    const latest = await jsonRequest(`${running.url}/v1/packages/citation-researcher/latest`);
    assert.equal(latest.status, 200);
    assert.equal(latest.json.version, "1.0.0");
    const missingVersion = await jsonRequest(`${running.url}/v1/packages/citation-researcher/9.9.9`);
    assert.equal(missingVersion.status, 404);
    assert.deepEqual(missingVersion.json, { error: "version not found" });
    const badVersion = await jsonRequest(`${running.url}/v1/packages/citation-researcher/1.0.0-01`);
    assert.equal(badVersion.status, 400);
    assert.deepEqual(badVersion.json, { error: "invalid version" });
    const missingPackage = await jsonRequest(`${running.url}/v1/packages/not-a-package`);
    assert.equal(missingPackage.status, 404);
    assert.deepEqual(missingPackage.json, { error: "package not found" });

    const method = await jsonRequest(`${running.url}/v1/me`, { method: "POST", body: {} });
    assert.equal(method.status, 405);
    assert.equal(method.headers.get("allow"), "GET");

    const hex = sha512Hex(agentGzip);
    rmSync(path.join(running.dataDir, "tarballs", `${hex}.tgz`));
    const broken = await fetch(running.url + agent.json.dist.tarball);
    assert.equal(broken.status, 500);
    assert.equal(await broken.text(), "");

    const otherPage = await fetch(`${running.url}/not-v1`);
    assert.equal(otherPage.status, 404);
    assert.deepEqual(await otherPage.json(), { error: "not found" });
  } finally {
    await running.close();
    rmSync(running.dataDir, { recursive: true, force: true });
  }
});

function gzipEntry({ name }) {
  const header = Buffer.alloc(512);
  header.write(name, 0, "utf8");
  header.write("0000644\0", 100, "ascii");
  header.write("0000000\0", 108, "ascii");
  header.write("0000000\0", 116, "ascii");
  header.write(`${"0".repeat(11)}\0`, 124, "ascii");
  header.write(`${"0".repeat(11)}\0`, 136, "ascii");
  header.fill(0x20, 148, 156);
  header[156] = 0x30;
  header.write("ustar\0", 257, "binary");
  header.write("00", 263, "ascii");
  let sum = 0;
  for (let i = 0; i < 512; i += 1) sum += header[i];
  const oct = sum.toString(8).padStart(6, "0");
  header.write(oct, 148, "ascii");
  header[154] = 0;
  header[155] = 0x20;
  return gzipSync(Buffer.concat([header, Buffer.alloc(1024)]));
}

test("listen rejects a port that is not an integer from 0 through 65535", async () => {
  const dataDir = tempDir();
  try {
    await assert.rejects(
      () => listen({ dataDir, port: 65536, handleWeb: () => false }),
      (err) => err instanceof Error && err.message === "invalid port",
    );
    await assert.rejects(
      () => listen({ dataDir, port: 1.5, handleWeb: () => false }),
      (err) => err.message === "invalid port",
    );
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test("a non-v1 GET is 404 when handleWeb returns false", async () => {
  const running = await start();
  try {
    const response = await fetch(`${running.url}/`);
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: "not found" });
  } finally {
    await running.close();
    rmSync(running.dataDir, { recursive: true, force: true });
  }
});

test("JSON routes reject the wrong content type", async () => {
  const running = await start();
  try {
    const response = await fetch(`${running.url}/v1/users`, {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: "{}",
    });
    assert.equal(response.status, 415);
    assert.deepEqual(await response.json(), { error: "content type must be application/json" });
  } finally {
    await running.close();
    rmSync(running.dataDir, { recursive: true, force: true });
  }
});

test("invalid content length is 400 before the body is read", async () => {
  const req = new EventEmitter();
  req.url = "/v1/users";
  req.method = "POST";
  req.headers = { "content-type": "application/json", "content-length": "nope" };
  req.destroy = () => {};
  const res = {
    status: 0,
    body: "",
    writableEnded: false,
    writeHead(status) { this.status = status; },
    end(body) { this.body = body === undefined ? "" : String(body); this.writableEnded = true; },
  };
  const handled = await handleApi(req, res, { db: null, dataDir: os.tmpdir(), url: "http://127.0.0.1:9" });
  assert.equal(handled, true);
  assert.equal(res.status, 400);
  assert.deepEqual(JSON.parse(res.body), { error: "invalid content length" });
});

test("an auth body over 64 KiB is 413 and a long URL is 414", async () => {
  const running = await start();
  try {
    const huge = await fetch(`${running.url}/v1/users`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: Buffer.alloc(64 * 1024 + 1, 0x61),
    });
    assert.equal(huge.status, 413);
    assert.deepEqual(await huge.json(), { error: "body too large" });
    const longUrl = await fetch(`${running.url}/${"a".repeat(4096)}`);
    assert.equal(longUrl.status, 414);
    assert.deepEqual(await longUrl.json(), { error: "uri too long" });
    const query = await fetch(`${running.url}/v1/packages?q=${"b".repeat(201)}`);
    assert.equal(query.status, 400);
    assert.deepEqual(await query.json(), { error: "invalid query" });
  } finally {
    await running.close();
    rmSync(running.dataDir, { recursive: true, force: true });
  }
});
