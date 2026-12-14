import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";
import {
  agentSummary,
  encodePackageName,
  escapeHtml,
  handleWeb,
  packagePath,
  renderNotice,
  renderPackage,
  renderPublish,
  renderSearch
} from "../src/web.js";

const TARBALL_MAX = 20971520;
const BODY_CAP = TARBALL_MAX + 65536;
const CSP = "default-src 'none'; style-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

const agentDoc = {
  name: "citation-researcher",
  version: "1.0.0",
  description: "Answer a question with citation-backed findings.",
  readme: "# Citation researcher\n",
  agent: true,
  manifest: {
    model: { id: "gpt-4o-mini" },
    tools: { citations: { description: "hidden" } },
    hooks: [
      { id: "compact", package: "@manifold/hooks", on: "before_model" },
      { id: "redact-secrets", package: "@manifold/hooks", on: "before_tool" },
      { id: "log-tool", package: "@manifold/hooks", on: "after_tool" },
      { id: "check-output", package: "@manifold/hooks", on: "before_return" }
    ]
  }
};

const libraryDoc = {
  name: "@manifold/hooks",
  version: "1.0.0",
  description: "Pure hooks for the Manifold harness: compact, redact-secrets, log-tool, check-output.",
  readme: "",
  agent: false
};

function preText(html, id) {
  const open = `<pre id="${id}">`;
  const start = html.indexOf(open);
  assert.notEqual(start, -1);
  const end = html.indexOf("</pre>", start);
  return html.slice(start + open.length, end);
}

function fakeReq({ method = "GET", url = "/", headers = {}, body = null, chunks = null } = {}) {
  const parts = chunks
    ? chunks.map((chunk) => (Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)))
    : body == null
      ? []
      : [Buffer.isBuffer(body) ? body : Buffer.from(body)];
  return {
    method,
    url,
    headers,
    resumed: false,
    reads: 0,
    resume() {
      this.resumed = true;
    },
    async *[Symbol.asyncIterator]() {
      this.reads += 1;
      for (const part of parts) yield part;
    }
  };
}

function fakeRes() {
  return {
    statusCode: 0,
    headers: {},
    body: Buffer.alloc(0),
    ended: false,
    setHeader(name, value) {
      this.headers[name.toLowerCase()] = String(value);
    },
    end(chunk) {
      this.ended = true;
      if (chunk == null) this.body = Buffer.alloc(0);
      else this.body = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    }
  };
}

function textOf(res) {
  return res.body.toString("utf8");
}

function ctxWith(overrides = {}) {
  const calls = { search: [], read: [], publish: [] };
  const ctx = {
    db: { id: "db" },
    dataDir: "/tmp/manifold-registry-test",
    searchPackages(db, q) {
      calls.search.push({ db, q });
      return { packages: [] };
    },
    readPackagePage(db, name, version) {
      calls.read.push({ db, name, version });
      return { status: 404, error: "package not found" };
    },
    publishGzip(db, dataDir, token, gzipBytes) {
      calls.publish.push({ db, dataDir, token, gzipBytes });
      return { status: 201, name: "citation-researcher", version: "1.0.0" };
    },
    ...overrides
  };
  return { ctx, calls };
}

function multipartBody(boundary, parts) {
  const chunks = [];
  for (const part of parts) {
    chunks.push(Buffer.from(`--${boundary}\r\n${part.headers}\r\n\r\n`));
    chunks.push(Buffer.isBuffer(part.body) ? part.body : Buffer.from(part.body));
    chunks.push(Buffer.from("\r\n"));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return Buffer.concat(chunks);
}

test("escapeHtml escapes the five characters and drops NUL", () => {
  assert.equal(escapeHtml("a&b<c>d\"e'f"), "a&amp;b&lt;c&gt;d&quot;e&#39;f");
  assert.equal(escapeHtml("a\u0000b"), "ab");
  assert.equal(escapeHtml("a\u0000b").includes("\u0000"), false);
});

test("encodePackageName and packagePath keep the scope in one segment", () => {
  assert.equal(encodePackageName("@manifold/hooks"), "@manifold%2Fhooks");
  assert.equal(packagePath("@manifold/hooks"), "/package/@manifold%2Fhooks");
  assert.equal(packagePath("citation-researcher", "1.0.0"), "/package/citation-researcher/1.0.0");
  assert.equal(packagePath("citation-researcher", "1.0.0+build.1"), "/package/citation-researcher/1.0.0%2Bbuild.1");
});

test("agentSummary reads model id, tool names, and hook ids", () => {
  assert.deepEqual(agentSummary(agentDoc.manifest), {
    modelId: "gpt-4o-mini",
    tools: ["citations"],
    hooks: ["compact", "redact-secrets", "log-tool", "check-output"]
  });
  assert.deepEqual(agentSummary({ tools: ["citations"], hooks: "nope", model: [] }), {
    modelId: null,
    tools: [],
    hooks: []
  });
  assert.deepEqual(agentSummary(null), { modelId: null, tools: [], hooks: [] });
  assert.deepEqual(agentSummary(["x"]), { modelId: null, tools: [], hooks: [] });
  assert.deepEqual(agentSummary({ model: { id: " gpt-4o-mini " } }).modelId, " gpt-4o-mini ");
  assert.deepEqual(
    agentSummary({ hooks: [null, { id: 1 }, { id: "ok" }, "x", []] }).hooks,
    ["ok"]
  );
});

test("renderPackage shows the agent fixture and escapes the readme", () => {
  const html = renderPackage({ doc: agentDoc, versions: ["1.0.0"] });
  assert.ok(html.includes('<title>citation-researcher@1.0.0</title>'));
  assert.ok(html.includes('<h1 id="package-name">citation-researcher</h1>'));
  assert.ok(html.includes('<p id="package-version">1.0.0</p>'));
  assert.ok(html.includes('<p id="package-description">Answer a question with citation-backed findings.</p>'));
  assert.equal(preText(html, "install-command"), "manifold-registry install citation-researcher@1.0.0 --out &lt;dir&gt;");
  assert.ok(html.includes('<p id="agent-model">gpt-4o-mini</p>'));
  assert.ok(html.includes('<ul id="agent-tools"><li>citations</li></ul>'));
  assert.ok(html.includes('<ul id="agent-hooks"><li>compact</li><li>redact-secrets</li><li>log-tool</li><li>check-output</li></ul>'));
  assert.equal(preText(html, "readme"), "# Citation researcher\n");
  assert.ok(html.includes('<a href="/package/citation-researcher/1.0.0" aria-current="page">1.0.0</a>'));
  assert.equal(html.includes("before_model"), false);
  assert.equal(html.includes("hidden"), false);
  assert.equal(html.includes("<script"), false);
});

test("renderPackage escapes publisher text and keeps version order", () => {
  const html = renderPackage({
    doc: {
      ...agentDoc,
      description: 'a <b> & "c"',
      readme: "<script>alert(1)</script>\u0000",
      name: "a<b"
    },
    versions: ["2.0.0", "1.0.0"]
  });
  assert.ok(html.includes('<title>a&lt;b@1.0.0</title>'));
  assert.ok(html.includes('<h1 id="package-name">a&lt;b</h1>'));
  assert.ok(html.includes('<p id="package-description">a &lt;b&gt; &amp; &quot;c&quot;</p>'));
  assert.equal(preText(html, "readme"), "&lt;script&gt;alert(1)&lt;/script&gt;");
  assert.equal(html.includes("<script>"), false);
  assert.equal(html.includes("\u0000"), false);
  const list = html.slice(html.indexOf('<ul id="versions">'), html.indexOf("</ul>", html.indexOf('<ul id="versions">')));
  assert.equal(
    list,
    '<ul id="versions">\n<li><a href="/package/a%3Cb/2.0.0">2.0.0</a></li>\n<li><a href="/package/a%3Cb/1.0.0" aria-current="page">1.0.0</a></li>\n'
  );
  assert.equal(list.includes('2.0.0" aria-current'), false);
});

test("renderPackage library page has no agent block", () => {
  const html = renderPackage({ doc: libraryDoc, versions: ["1.0.0"] });
  assert.ok(html.includes("@manifold/hooks"));
  assert.equal(preText(html, "install-command"), "manifold-registry install @manifold/hooks@1.0.0 --out &lt;dir&gt;");
  assert.equal(/id="agent/.test(html), false);
  assert.equal(html.includes('id="agent"'), false);
});

test("renderPackage omits an empty model id and tolerates non-strings", () => {
  const emptyModel = renderPackage({
    doc: { ...agentDoc, manifest: { model: { id: "" }, tools: {}, hooks: [] } },
    versions: ["1.0.0"]
  });
  assert.equal(emptyModel.includes('id="agent-model"'), false);
  assert.ok(emptyModel.includes('<ul id="agent-tools"></ul>'));
  assert.ok(emptyModel.includes('<ul id="agent-hooks"></ul>'));
  assert.ok(emptyModel.includes('id="agent"'));
  const blank = renderPackage({
    doc: { name: "citation-researcher", version: "1.0.0", description: 4, readme: null, agent: "true" },
    versions: ["1.0.0"]
  });
  assert.ok(blank.includes('<p id="package-description"></p>'));
  assert.equal(preText(blank, "readme"), "");
  assert.equal(/id="agent/.test(blank), false);
});

test("renderSearch escapes the query and skips a hit with no string name", () => {
  const hostile = renderSearch({ q: '"><script>', packages: [] });
  assert.ok(hostile.includes('<title>Registry</title>'));
  assert.ok(hostile.includes('value="&quot;&gt;&lt;script&gt;"'));
  assert.ok(hostile.includes("<ul id=\"packages\"></ul>"));
  assert.equal(hostile.includes("<script>"), false);
  const html = renderSearch({
    q: "",
    packages: [
      { name: 1, version: "9.9.9", description: "skip" },
      {
        name: "@manifold/hooks",
        version: "1.0.0",
        description: "hooks",
        keywords: ["secret-keyword"],
        updated: "2026-12-14T00:00:00.000Z"
      },
      { name: "bare" }
    ]
  });
  assert.ok(html.includes('<a href="/package/@manifold%2Fhooks">@manifold/hooks</a> <span>1.0.0</span><p>hooks</p>'));
  assert.ok(html.includes('<a href="/package/bare">bare</a> <span></span><p></p>'));
  assert.equal(html.includes("secret-keyword"), false);
  assert.equal(html.includes("2026-12-14"), false);
  assert.equal(html.includes("9.9.9"), false);
  assert.equal(html.includes("skip"), false);
});

test("renderPublish omits the error until a submit fails", () => {
  const html = renderPublish({});
  assert.ok(html.includes('<title>Publish</title>'));
  assert.ok(html.includes('<form id="publish-form" action="/publish" method="post" enctype="multipart/form-data">'));
  assert.ok(html.includes('<input id="token" type="password" name="token" autocomplete="off" required>'));
  assert.equal(/<input id="token"[^>]*\svalue=/.test(html), false);
  assert.ok(html.includes('<input id="tarball" type="file" name="tarball" accept=".tgz,application/gzip" required>'));
  assert.equal(preText(html, "cli-publish"), "manifold-registry publish [dir]");
  assert.equal(html.includes('id="error"'), false);
  assert.equal(html.includes("<script"), false);
  const failed = renderPublish({ error: "not the owner <b>" });
  assert.ok(failed.indexOf("</form>") < failed.indexOf('<p id="error">'));
  assert.ok(failed.indexOf('<p id="error">') < failed.indexOf('id="cli-publish"'));
  assert.ok(failed.includes('<p id="error">not the owner &lt;b&gt;</p>'));
  assert.equal(preText(failed, "cli-publish"), "manifold-registry publish [dir]");
});

test("renderNotice is the shell plus the escaped message", () => {
  const html = renderNotice("not found <b>");
  assert.ok(html.startsWith("<!DOCTYPE html>\n"));
  assert.ok(html.includes('<html lang="en">'));
  assert.ok(html.includes('<meta charset="utf-8">'));
  assert.ok(html.includes('<title>Registry</title>'));
  assert.ok(html.includes('<link rel="stylesheet" href="/registry.css">'));
  assert.ok(html.includes('<a href="/">Registry</a>'));
  assert.ok(html.includes('<a href="/publish">Publish</a>'));
  assert.ok(html.includes('<p id="error">not found &lt;b&gt;</p>'));
  assert.equal(html.includes("publish-form"), false);
  assert.equal(html.includes("package-name"), false);
  assert.equal(html.includes("<script"), false);
});

test("stylesheet has no remote url", () => {
  const css = readFileSync(new URL("../src/registry.css", import.meta.url), "utf8");
  assert.ok(css.includes("font: 16px/1.45 ui-sans-serif, system-ui, sans-serif;"));
  assert.ok(css.includes("max-width: 64rem;"));
  assert.ok(css.includes("white-space: pre-wrap;"));
  assert.ok(css.includes("overflow-wrap: anywhere;"));
  assert.ok(css.includes("font: inherit;"));
  assert.equal(css.includes("url("), false);
});

test("web.js imports the path helpers and not the server", () => {
  const source = readFileSync(new URL("../src/web.js", import.meta.url), "utf8");
  assert.ok(source.includes('from "./http.js"'));
  assert.ok(source.includes('from "./names.js"'));
  assert.equal(source.includes("server.js"), false);
  assert.equal(source.includes("<script"), false);
});

test("GET / searches with an empty query", async () => {
  const { ctx, calls } = ctxWith();
  const req = fakeReq({ method: "GET", url: "/" });
  const res = fakeRes();
  assert.equal(await handleWeb(req, res, ctx), true);
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers["content-type"], "text/html; charset=utf-8");
  assert.equal(res.headers["content-security-policy"], CSP);
  assert.equal(res.headers["content-security-policy"].includes("script-src"), false);
  assert.equal(res.headers["x-content-type-options"], "nosniff");
  assert.equal(res.headers["cache-control"], "no-store");
  assert.equal(res.headers["content-length"], String(res.body.length));
  assert.equal(res.headers["set-cookie"], undefined);
  const html = textOf(res);
  assert.ok(html.includes('id="search-form"'));
  assert.ok(html.includes('id="packages"'));
  assert.deepEqual(calls.search, [{ db: ctx.db, q: "" }]);
  assert.equal(req.resumed, true);
  assert.equal(req.reads, 0);
});

test("GET / uses the first query value without trimming", async () => {
  const { ctx, calls } = ctxWith();
  const spaced = fakeReq({ method: "GET", url: "/?q=%20ab%20" });
  await handleWeb(spaced, fakeRes(), ctx);
  const first = fakeReq({ method: "GET", url: "/?q=one&q=two" });
  await handleWeb(first, fakeRes(), ctx);
  const named = fakeReq({ method: "GET", url: "/?q=citation" });
  await handleWeb(named, fakeRes(), ctx);
  assert.deepEqual(calls.search.map((call) => call.q), [" ab ", "one", "citation"]);
});

test("GET /package passes the raw name through parsePackageName", async () => {
  const { ctx, calls } = ctxWith({
    readPackagePage(db, name, version) {
      calls.read.push({ db, name, version });
      return { status: 200, doc: agentDoc, versions: ["1.0.0"] };
    }
  });
  const req = fakeReq({ method: "GET", url: "/package/citation-researcher" });
  const res = fakeRes();
  await handleWeb(req, res, ctx);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(calls.read, [{ db: ctx.db, name: "citation-researcher", version: undefined }]);
  assert.ok(textOf(res).includes('id="agent-model">gpt-4o-mini'));
  assert.equal(req.resumed, true);
  assert.equal(req.reads, 0);
});

test("scoped package urls stay one segment", async () => {
  const { ctx, calls } = ctxWith({
    readPackagePage(db, name, version) {
      calls.read.push({ db, name, version });
      return { status: 200, doc: libraryDoc, versions: ["1.0.0"] };
    }
  });
  for (const url of ["/package/@manifold%2Fhooks", "/package/%40manifold%2Fhooks"]) {
    const res = fakeRes();
    await handleWeb(fakeReq({ method: "GET", url }), res, ctx);
    const html = textOf(res);
    assert.equal(res.statusCode, 200);
    assert.ok(html.includes("@manifold/hooks"));
    assert.equal(/id="agent/.test(html), false);
  }
  assert.deepEqual(calls.read.map((call) => call.name), ["@manifold/hooks", "@manifold/hooks"]);
  assert.deepEqual(calls.read.map((call) => call.version), [undefined, undefined]);
});

test("latest renders the concrete version from the reader", async () => {
  const { ctx, calls } = ctxWith({
    readPackagePage(db, name, version) {
      calls.read.push({ db, name, version });
      return { status: 200, doc: agentDoc, versions: ["1.0.0"] };
    }
  });
  const res = fakeRes();
  await handleWeb(fakeReq({ method: "GET", url: "/package/citation-researcher/latest" }), res, ctx);
  assert.deepEqual(calls.read, [{ db: ctx.db, name: "citation-researcher", version: "latest" }]);
  const html = textOf(res);
  assert.ok(html.includes('<p id="package-version">1.0.0</p>'));
  assert.equal(html.includes("latest"), false);
});

test("a version segment is decoded once", async () => {
  const { ctx, calls } = ctxWith({
    readPackagePage(db, name, version) {
      calls.read.push({ db, name, version });
      return { status: 200, doc: { ...agentDoc, version: "1.0.0+build.1" }, versions: ["1.0.0+build.1"] };
    }
  });
  await handleWeb(fakeReq({ method: "GET", url: "/package/citation-researcher/1.0.0%2Bbuild.1" }), fakeRes(), ctx);
  assert.equal(calls.read[0].version, "1.0.0+build.1");
});

test("a bad percent in the version is bad path and a bad name is invalid name", async () => {
  const { ctx, calls } = ctxWith();
  const version = fakeRes();
  await handleWeb(fakeReq({ method: "GET", url: "/package/citation-researcher/%ZZ" }), version, ctx);
  assert.equal(version.statusCode, 400);
  assert.ok(textOf(version).includes('<p id="error">bad path</p>'));
  assert.equal(textOf(version).includes("package-name"), false);
  const encoded = fakeRes();
  await handleWeb(fakeReq({ method: "GET", url: "/package/%2540manifold%252Fhooks" }), encoded, ctx);
  assert.equal(encoded.statusCode, 400);
  assert.ok(textOf(encoded).includes('<p id="error">invalid name</p>'));
  assert.equal(calls.read.length, 0);
});

test("a reader failure is the notice page", async () => {
  const { ctx } = ctxWith({
    readPackagePage() {
      return { status: 404, error: "package not found" };
    }
  });
  const res = fakeRes();
  await handleWeb(fakeReq({ method: "GET", url: "/package/citation-researcher" }), res, ctx);
  assert.equal(res.statusCode, 404);
  assert.ok(textOf(res).includes('<p id="error">package not found</p>'));
  assert.equal(textOf(res).includes("package-name"), false);
  assert.equal(textOf(res).includes("publish-form"), false);
});

test("a trailing slash and an unknown path are 404", async () => {
  const { ctx, calls } = ctxWith();
  for (const url of ["/package/citation-researcher/", "/nope", "/v1foo", "/publish/", "/package/"]) {
    const req = fakeReq({ method: "GET", url });
    const res = fakeRes();
    assert.equal(await handleWeb(req, res, ctx), true);
    assert.equal(res.statusCode, 404);
    assert.ok(textOf(res).includes('<p id="error">not found</p>'));
    assert.equal(req.resumed, true);
    assert.equal(req.reads, 0);
  }
  assert.equal(calls.read.length, 0);
  assert.equal(calls.search.length, 0);
});

test("/v1 falls through without reading or resuming", async () => {
  const { ctx, calls } = ctxWith();
  for (const url of ["/v1", "/v1/", "/v1/packages", "/v1/packages?q=citation"]) {
    let resumed = false;
    const req = {
      method: "POST",
      url,
      headers: { "content-type": "application/json" },
      resume() {
        resumed = true;
      },
      async *[Symbol.asyncIterator]() {
        throw new Error("read");
      }
    };
    const res = fakeRes();
    assert.equal(await handleWeb(req, res, ctx), false);
    assert.equal(res.ended, false);
    assert.equal(resumed, false);
  }
  assert.equal(calls.search.length, 0);
  assert.equal(calls.publish.length, 0);
});

test("the wrong method on a known path is 405", async () => {
  const { ctx, calls } = ctxWith();
  const home = fakeRes();
  const homeReq = fakeReq({ method: "POST", url: "/", body: "ignored" });
  await handleWeb(homeReq, home, ctx);
  assert.equal(home.statusCode, 405);
  assert.equal(home.headers.allow, "GET");
  assert.ok(textOf(home).includes('<p id="error">method not allowed</p>'));
  assert.ok(textOf(home).includes('<title>Registry</title>'));
  assert.equal(homeReq.resumed, true);
  assert.equal(homeReq.reads, 0);
  const publish = fakeRes();
  await handleWeb(fakeReq({ method: "PUT", url: "/publish" }), publish, ctx);
  assert.equal(publish.statusCode, 405);
  assert.equal(publish.headers.allow, "GET, POST");
  const css = fakeRes();
  await handleWeb(fakeReq({ method: "DELETE", url: "/registry.css" }), css, ctx);
  assert.equal(css.statusCode, 405);
  assert.equal(css.headers.allow, "GET");
  const pkg = fakeRes();
  await handleWeb(fakeReq({ method: "POST", url: "/package/citation-researcher" }), pkg, ctx);
  assert.equal(pkg.statusCode, 405);
  assert.equal(pkg.headers.allow, "GET");
  assert.equal(calls.read.length, 0);
  assert.equal(calls.search.length, 0);
});

test("GET /publish ignores the query and leaves the token empty", async () => {
  const { ctx, calls } = ctxWith();
  const req = fakeReq({ method: "GET", url: "/publish?token=secret-token" });
  const res = fakeRes();
  await handleWeb(req, res, ctx);
  const html = textOf(res);
  assert.equal(res.statusCode, 200);
  assert.ok(html.includes('enctype="multipart/form-data"'));
  assert.ok(html.includes('name="token"'));
  assert.ok(html.includes('name="tarball"'));
  assert.ok(html.includes('id="cli-publish"'));
  assert.equal(/<input id="token"[^>]*\svalue=/.test(html), false);
  assert.equal(html.includes("secret-token"), false);
  assert.equal(calls.publish.length, 0);
  assert.equal(req.resumed, true);
  assert.equal(req.reads, 0);
});

test("GET /registry.css serves the stylesheet", async () => {
  const css = readFileSync(new URL("../src/registry.css", import.meta.url), "utf8");
  const { ctx } = ctxWith();
  const res = fakeRes();
  assert.equal(await handleWeb(fakeReq({ method: "GET", url: "/registry.css" }), res, ctx), true);
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers["content-type"], "text/css; charset=utf-8");
  assert.equal(res.headers["x-content-type-options"], "nosniff");
  assert.equal(res.headers["cache-control"], "no-store");
  assert.equal(res.headers["content-security-policy"], undefined);
  assert.equal(res.headers["content-length"], String(Buffer.byteLength(css)));
  assert.equal(textOf(res), css);
});

test("POST /publish redirects with publishGzip(db, dataDir, token, gzipBytes)", async () => {
  const gzipBytes = Buffer.from([0x1f, 0x8b, 0x00, 0xff]);
  const form = new FormData();
  form.append("token", "secret-token");
  form.append("tarball", new Blob([gzipBytes]), "../escape.tgz");
  const request = new Request("http://127.0.0.1/publish", { method: "POST", body: form });
  const body = Buffer.from(await request.arrayBuffer());
  const { ctx, calls } = ctxWith();
  const logs = [];
  const methods = ["log", "info", "warn", "error", "debug"];
  const saved = {};
  for (const method of methods) {
    saved[method] = console[method];
    console[method] = (...args) => logs.push(args);
  }
  try {
    const req = fakeReq({
      method: "POST",
      url: "/publish",
      headers: {
        "content-type": request.headers.get("content-type"),
        "content-length": String(body.length)
      },
      chunks: [body.subarray(0, 20), body.subarray(20)]
    });
    const res = fakeRes();
    assert.equal(await handleWeb(req, res, ctx), true);
    assert.equal(res.statusCode, 303);
    assert.equal(res.headers.location, "/package/citation-researcher/1.0.0");
    assert.equal(res.body.length, 0);
    assert.equal(res.headers["content-length"], "0");
    assert.equal(res.headers["set-cookie"], undefined);
    assert.equal(textOf(res).includes("secret-token"), false);
    assert.equal(String(res.headers.location).includes("secret-token"), false);
    assert.equal(String(res.headers.location).includes("escape"), false);
    assert.equal(calls.publish.length, 1);
    assert.equal(calls.publish[0].db, ctx.db);
    assert.equal(calls.publish[0].dataDir, ctx.dataDir);
    assert.equal(calls.publish[0].token, "secret-token");
    assert.equal(Buffer.compare(calls.publish[0].gzipBytes, gzipBytes), 0);
    assert.equal(logs.length, 0);
    assert.equal(req.reads, 1);
  } finally {
    for (const method of methods) console[method] = saved[method];
  }
});

test("a quoted boundary keeps spaces in the token and ignores the filename", async () => {
  const gzipBytes = Buffer.from([0, 1, 255, 10]);
  const boundary = "abc+def";
  const body = multipartBody(boundary, [
    {
      headers: 'Content-Disposition: form-data; name="tarball"; filename="../escape.tgz"',
      body: gzipBytes
    },
    {
      headers: 'Content-Disposition: form-data; name="token"',
      body: "  x  "
    }
  ]);
  const { ctx, calls } = ctxWith();
  const res = fakeRes();
  await handleWeb(fakeReq({
    method: "POST",
    url: "/publish",
    headers: { "content-type": `multipart/form-data; charset=utf-8; boundary="${boundary}"` },
    body
  }), res, ctx);
  assert.equal(res.statusCode, 303);
  assert.equal(calls.publish[0].token, "  x  ");
  assert.equal(Buffer.compare(calls.publish[0].gzipBytes, gzipBytes), 0);
  assert.equal(res.headers.location.includes("escape"), false);
});

test("publishGzip failures render the publish page and hide the token", async () => {
  const boundary = "abc";
  const body = multipartBody(boundary, [
    { headers: 'Content-Disposition: form-data; name="token"', body: "secret-token" },
    { headers: 'Content-Disposition: form-data; name="tarball"; filename="pkg.tgz"', body: "gzip" }
  ]);
  const headers = { "content-type": `multipart/form-data; boundary=${boundary}` };
  const owned = ctxWith({
    publishGzip(db, dataDir, token, gzipBytes) {
      owned.calls.publish.push({ db, dataDir, token, gzipBytes });
      return { status: 403, error: "not the owner <b>" };
    }
  });
  const denied = fakeRes();
  await handleWeb(fakeReq({ method: "POST", url: "/publish", headers, body }), denied, owned.ctx);
  assert.equal(denied.statusCode, 403);
  assert.equal(denied.headers["content-type"], "text/html; charset=utf-8");
  assert.equal(denied.headers["content-security-policy"], CSP);
  const html = textOf(denied);
  assert.ok(html.includes('id="error"'));
  assert.ok(html.includes("not the owner &lt;b&gt;"));
  assert.ok(html.includes('id="publish-form"'));
  assert.equal(html.includes("secret-token"), false);
  assert.equal(html.includes("<b>"), false);

  const thrown = ctxWith({
    publishGzip() {
      throw new Error("secret-token blew up");
    }
  });
  const crashed = fakeRes();
  await handleWeb(fakeReq({ method: "POST", url: "/publish", headers, body }), crashed, thrown.ctx);
  assert.equal(crashed.statusCode, 500);
  assert.ok(textOf(crashed).includes('<p id="error">publish failed</p>'));
  assert.equal(textOf(crashed).includes("secret-token"), false);
  assert.equal(textOf(crashed).includes("blew up"), false);

  const weird = ctxWith({
    publishGzip() {
      return { status: 201, name: "a!b", version: "1.0.0" };
    }
  });
  const badLoc = fakeRes();
  await handleWeb(fakeReq({ method: "POST", url: "/publish", headers, body }), badLoc, weird.ctx);
  assert.equal(badLoc.statusCode, 500);
  assert.ok(textOf(badLoc).includes('<p id="error">publish failed</p>'));
  assert.equal(badLoc.headers.location, undefined);
});

test("form errors do not call publishGzip", async () => {
  const boundary = "abc";
  const headers = { "content-type": `multipart/form-data; boundary=${boundary}` };
  const cases = [
    {
      body: multipartBody(boundary, [
        { headers: 'Content-Disposition: form-data; name="token"', body: "" },
        { headers: 'Content-Disposition: form-data; name="tarball"', body: "Z" }
      ]),
      status: 400,
      error: "token is required"
    },
    {
      body: multipartBody(boundary, [
        { headers: 'Content-Disposition: form-data; name="token"', body: "secret-token" },
        { headers: 'Content-Disposition: form-data; name="tarball"; filename="a.tgz"', body: "" }
      ]),
      status: 400,
      error: "tarball is required"
    },
    {
      body: multipartBody(boundary, [
        { headers: 'Content-Disposition: form-data; name="token"\r\nContent-Transfer-Encoding: binary', body: "secret-token" },
        { headers: 'Content-Disposition: form-data; name="tarball"', body: "Z" }
      ]),
      status: 400,
      error: "malformed form"
    },
    {
      body: multipartBody(boundary, [
        { headers: 'Content-Disposition: form-data; name="token"', body: "a" },
        { headers: 'Content-Disposition: form-data; name="token"', body: "b" },
        { headers: 'Content-Disposition: form-data; name="tarball"', body: "Z" }
      ]),
      status: 400,
      error: "malformed form"
    },
    {
      body: multipartBody(boundary, [
        { headers: 'Content-Disposition: form-data; name="token"', body: "a" },
        { headers: 'Content-Disposition: form-data; name="note"', body: "b" },
        { headers: 'Content-Disposition: form-data; name="tarball"', body: "Z" }
      ]),
      status: 400,
      error: "malformed form"
    },
    {
      body: multipartBody(boundary, [
        { headers: 'Content-Disposition: form-data; filename="a.tgz"', body: "Z" }
      ]),
      status: 400,
      error: "malformed form"
    },
    {
      body: multipartBody(boundary, [
        { headers: 'Content-Disposition: form-data; name="token"', body: Buffer.from([0xff]) },
        { headers: 'Content-Disposition: form-data; name="tarball"', body: "Z" }
      ]),
      status: 400,
      error: "malformed form"
    },
    {
      body: multipartBody(boundary, [
        { headers: 'Content-Disposition: form-data; name="token"', body: "a".repeat(4097) },
        { headers: 'Content-Disposition: form-data; name="tarball"', body: "Z" }
      ]),
      status: 400,
      error: "malformed form"
    },
    {
      body: Buffer.from("not-multipart"),
      headers: { "content-type": "text/plain" },
      status: 400,
      error: "malformed form"
    },
    {
      body: multipartBody(boundary, [
        { headers: 'Content-Disposition: form-data; name="token"', body: "a" },
        { headers: 'Content-Disposition: form-data; name="tarball"', body: "Z" }
      ]),
      headers: { "content-type": "multipart/form-data" },
      status: 400,
      error: "malformed form"
    }
  ];
  for (const item of cases) {
    const { ctx, calls } = ctxWith();
    const res = fakeRes();
    await handleWeb(fakeReq({
      method: "POST",
      url: "/publish",
      headers: item.headers ?? headers,
      body: item.body
    }), res, ctx);
    assert.equal(res.statusCode, item.status);
    assert.ok(textOf(res).includes(`<p id="error">${item.error}</p>`), item.error);
    assert.ok(textOf(res).includes('id="publish-form"'));
    assert.equal(calls.publish.length, 0);
  }
});

test("a tarball part over 20 MiB is 413 and does not publish", async () => {
  const boundary = "abc";
  const body = multipartBody(boundary, [
    { headers: 'Content-Disposition: form-data; name="token"', body: "secret-token" },
    { headers: 'Content-Disposition: form-data; name="tarball"; filename="big.tgz"', body: Buffer.alloc(TARBALL_MAX + 1, 1) }
  ]);
  assert.ok(body.length <= BODY_CAP);
  const { ctx, calls } = ctxWith();
  const res = fakeRes();
  await handleWeb(fakeReq({
    method: "POST",
    url: "/publish",
    headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
    body
  }), res, ctx);
  assert.equal(res.statusCode, 413);
  assert.ok(textOf(res).includes('<p id="error">tarball exceeds 20 MiB</p>'));
  assert.equal(textOf(res).includes("secret-token"), false);
  assert.equal(calls.publish.length, 0);
});

test("Content-Length above the body cap is 413 without reading", async () => {
  const { ctx, calls } = ctxWith();
  const req = fakeReq({
    method: "POST",
    url: "/publish",
    headers: {
      "content-type": "multipart/form-data; boundary=abc",
      "content-length": String(BODY_CAP + 1)
    },
    body: Buffer.from("small")
  });
  const res = fakeRes();
  await handleWeb(req, res, ctx);
  assert.equal(res.statusCode, 413);
  assert.ok(textOf(res).includes('<p id="error">tarball exceeds 20 MiB</p>'));
  assert.equal(calls.publish.length, 0);
  assert.equal(req.reads, 0);
  assert.equal(req.resumed, true);
});

test("a stream past the body cap is 413", async () => {
  const { ctx, calls } = ctxWith();
  const res = fakeRes();
  await handleWeb(fakeReq({
    method: "POST",
    url: "/publish",
    headers: { "content-type": "multipart/form-data; boundary=abc" },
    body: Buffer.alloc(BODY_CAP + 1, 0x61)
  }), res, ctx);
  assert.equal(res.statusCode, 413);
  assert.ok(textOf(res).includes("tarball exceeds 20 MiB"));
  assert.equal(calls.publish.length, 0);
});
