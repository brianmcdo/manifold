# Registry Web Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Serve the registry's search, package, and publish pages as server-rendered HTML, including a no-script multipart publish form.

**Architecture:** `registry/src/web.js` renders four HTML documents and finishes every response except `/v1` and `/v1/*`, which return false without reading the body. Package names come from `splitRawUrl` in `./http.js` and `parsePackageName` in `./names.js`. Those calls keep `%2F` inside one path segment. The publish form is `POST /publish` as `multipart/form-data` with fields `token` and `tarball`. A passing submit calls `publishGzip(db, dataDir, token, gzipBytes)` and answers `303` to the package path. Tests call `handleWeb` with a fake request, a fake response, and a fake `WebCtx`. They do not listen on a socket.

**Tech Stack:** Plain JavaScript, ESM, Node `>=22.13`, `node:test`, `node:assert/strict`, and `node:fs` `readFileSync`. No dependencies, no TypeScript, no client script, and no frontend build.

## Global Constraints

- `docs/swarm/03-registry-contract.md` wins over `docs/research/registry-web.md` and `docs/research/registry-server.md`.
- This plan creates only `registry/src/web.js`, `registry/src/registry.css`, and `registry/test/web.test.js`. Do not create or edit the server modules, the CLI, `registry/package.json`, or `spec/`.
- Plain JavaScript, ESM, Node `>=22.13`, no dependencies. Tests are `node --test`. They must not call a public host, a model, or Docker, and they must not write `registry/data/`.
- Run every test command from the repository root: `node --test registry/test/web.test.js`. `registry/package.json` is the server part's file and must contain `"type": "module"` before this command loads these files on Node 22.13. This plan does not write that file.
- `web.js` imports `splitRawUrl` from `./http.js` and `parsePackageName` from `./names.js`. It does not import `./server.js`. Those two modules must not boot a listener. `splitRawUrl(rawUrl)` returns `{ segments, query }`: `segments` is the raw path split on `/` with no WHATWG decode, and `query` is a `URLSearchParams` of the string after the first `?`. `parsePackageName(rawSegment)` returns the decoded package name or throws an error whose `status` is `400` and whose `message` is `invalid name`.
- Do not parse package names with `new URL(req.url, "http://127.0.0.1").pathname`. That decode turns `%2F` into a slash and splits `@manifold%2Fhooks` into two segments.
- `WebCtx` is `{ db, dataDir, searchPackages, readPackagePage, publishGzip }`. `searchPackages(db, q)` returns `{ packages }`. `readPackagePage(db, name, version)` takes `version === undefined` for latest and returns `{ status: 200, doc, versions }` or `{ status, error }`. `publishGzip(db, dataDir, token, gzipBytes)` returns `{ status: 201, name, version }` or `{ status, error }`. The three functions are synchronous. Expected failures do not throw.
- `POST /publish` is multipart. There is no client script, no `PUT` from the page, and no `Authorization` header on the HTML route. The token is a form field. The HTML route writes no log line and does not log the token, the body, or request headers.
- The readme is escaped text inside `<pre id="readme">`. It is not Markdown and not HTML. Every publisher-controlled string goes through `escapeHtml`.
- Install text, before escaping, is `manifold-registry install <name>@<version> --out <dir>`. Publish text is `manifold-registry publish [dir]`.
- Web unit tests do not import `registry/src/server.js`, `registry/src/http.js`, `registry/src/names.js`, `citation-researcher/`, or `hooks/`. They pass `req.url` to `handleWeb`. They do not call `listen` and do not bind a port.
- The v1 bar's running-server publish of `citation-researcher` and `hooks/` is a server/CLI test. Do not add it to `registry/test/web.test.js`.

## File structure

- `registry/src/web.js` owns `handleWeb`, `escapeHtml`, `encodePackageName`, `packagePath`, `agentSummary`, the four renderers, and the multipart parser. It reads `registry.css` once at import.
- `registry/src/registry.css` is the only stylesheet. It has no publisher data and no remote `url()`.
- `registry/test/web.test.js` drives the exports and `handleWeb` through a fake `WebCtx`.

---

### Task 1: Escape, package paths, and agent summary

**Files:**
- Create: `registry/src/web.js`
- Test: `registry/test/web.test.js`

**Interfaces:**
- Consumes: nothing
- Produces:
  - `escapeHtml(value)` returns a string. U+0000 is deleted first. Then `&`, `<`, `>`, `"`, and `'` become `&amp;`, `&lt;`, `&gt;`, `&quot;`, and `&#39;`.
  - `encodePackageName(name)` returns `encodeURIComponent(name)` with `%40` restored to `@`. `encodePackageName("@manifold/hooks")` is `@manifold%2Fhooks`.
  - `packagePath(name, version)` returns `/package/` plus `encodePackageName(name)`. A `version` of `undefined` stops there. Any other version appends `/` plus `encodeURIComponent(version)`. `+` in a version becomes `%2B`.
  - `agentSummary(manifest)` returns `{ modelId, tools, hooks }`. A non-object, `null`, or array returns `{ modelId: null, tools: [], hooks: [] }`. `modelId` is `manifest.model.id` when `manifest.model` is a plain object and `id` is a string, otherwise `null`. The string is not trimmed. `tools` is `Object.keys(manifest.tools)` when `manifest.tools` is a plain object, otherwise `[]`. An array of tools is `[]`. `hooks` keeps each plain object's string `id` from `manifest.hooks` when that value is an array, in order, and skips everything else. A plain object is `typeof value === "object" && value !== null && !Array.isArray(value)`.

- [ ] **Step 1: Write the failing test**

Create `registry/test/web.test.js`:

```javascript
import assert from "node:assert/strict";
import test from "node:test";
import { agentSummary, encodePackageName, escapeHtml, packagePath } from "../src/web.js";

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
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test registry/test/web.test.js`

Expected: FAIL. The error is `ERR_MODULE_NOT_FOUND` for `../src/web.js`.

- [ ] **Step 3: Write the minimal implementation**

Create `registry/src/web.js`:

```javascript
export function escapeHtml(value) {
  return String(value)
    .replaceAll("\u0000", "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function encodePackageName(name) {
  return encodeURIComponent(name).replaceAll("%40", "@");
}

export function packagePath(name, version) {
  const base = `/package/${encodePackageName(name)}`;
  if (version === undefined) return base;
  return `${base}/${encodeURIComponent(version)}`;
}

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function agentSummary(manifest) {
  if (!isPlainObject(manifest)) return { modelId: null, tools: [], hooks: [] };
  const modelId = isPlainObject(manifest.model) && typeof manifest.model.id === "string"
    ? manifest.model.id
    : null;
  const tools = isPlainObject(manifest.tools) ? Object.keys(manifest.tools) : [];
  const hooks = [];
  if (Array.isArray(manifest.hooks)) {
    for (const hook of manifest.hooks) {
      if (isPlainObject(hook) && typeof hook.id === "string") hooks.push(hook.id);
    }
  }
  return { modelId, tools, hooks };
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test registry/test/web.test.js`

Expected: PASS. 3 tests, 0 failures.

- [ ] **Step 5: Commit**

```bash
git add registry/src/web.js registry/test/web.test.js
git commit -m "feat: add registry HTML escaping helpers"
```

---

### Task 2: Page documents and stylesheet

**Files:**
- Modify: `registry/src/web.js`
- Create: `registry/src/registry.css`
- Modify: `registry/test/web.test.js`

**Interfaces:**
- Consumes: `escapeHtml`, `packagePath`, and `agentSummary` from Task 1
- Produces: full HTML documents from `renderSearch({ q, packages })`, `renderPackage({ doc, versions })`, `renderPublish({ error })`, and `renderNotice(error)`. `renderPublish` omits `<p id="error">` when `error` is `undefined`. Titles are `Registry` for search and notice, `Publish` for the publish page, and `doc.name + "@" + doc.version` for a package. The shell is the document in the web research note section 4.2. `#agent` is rendered only when `doc.agent === true`. An empty or null model id omits `<p id="agent-model">`. The tool and hook lists stay. A non-string description or readme renders as an empty element. The characters inside `<pre id="install-command">`, `<pre id="readme">`, and `<pre id="cli-publish">` are exactly the escaped string.

- [ ] **Step 1: Write the failing test**

Replace `registry/test/web.test.js` with:

```javascript
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";
import {
  agentSummary,
  encodePackageName,
  escapeHtml,
  packagePath,
  renderNotice,
  renderPackage,
  renderPublish,
  renderSearch
} from "../src/web.js";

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
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test registry/test/web.test.js`

Expected: FAIL. The error includes `does not provide an export named` for `renderNotice`, `renderPackage`, `renderPublish`, or `renderSearch`.

- [ ] **Step 3: Write the minimal implementation**

Replace `registry/src/web.js` with:

```javascript
export function escapeHtml(value) {
  return String(value)
    .replaceAll("\u0000", "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function encodePackageName(name) {
  return encodeURIComponent(name).replaceAll("%40", "@");
}

export function packagePath(name, version) {
  const base = `/package/${encodePackageName(name)}`;
  if (version === undefined) return base;
  return `${base}/${encodeURIComponent(version)}`;
}

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function agentSummary(manifest) {
  if (!isPlainObject(manifest)) return { modelId: null, tools: [], hooks: [] };
  const modelId = isPlainObject(manifest.model) && typeof manifest.model.id === "string"
    ? manifest.model.id
    : null;
  const tools = isPlainObject(manifest.tools) ? Object.keys(manifest.tools) : [];
  const hooks = [];
  if (Array.isArray(manifest.hooks)) {
    for (const hook of manifest.hooks) {
      if (isPlainObject(hook) && typeof hook.id === "string") hooks.push(hook.id);
    }
  }
  return { modelId, tools, hooks };
}

function documentPage(title, main) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${escapeHtml(title)}</title>
<link rel="stylesheet" href="/registry.css">
</head>
<body>
<header>
<a href="/">Registry</a>
<a href="/publish">Publish</a>
</header>
<main>
${main}
</main>
</body>
</html>
`;
}

export function renderSearch({ q, packages }) {
  const items = [];
  for (const hit of packages) {
    if (!hit || typeof hit.name !== "string") continue;
    const version = typeof hit.version === "string" ? escapeHtml(hit.version) : "";
    const description = typeof hit.description === "string" ? escapeHtml(hit.description) : "";
    items.push(`<li><a href="${escapeHtml(packagePath(hit.name))}">${escapeHtml(hit.name)}</a> <span>${version}</span><p>${description}</p></li>`);
  }
  const list = items.length === 0
    ? `<ul id="packages"></ul>`
    : `<ul id="packages">\n${items.join("\n")}\n</ul>`;
  const main = `<form id="search-form" action="/" method="get">
<label for="q">Search</label>
<input id="q" type="search" name="q" value="${escapeHtml(q)}">
<button type="submit">Search</button>
</form>
${list}`;
  return documentPage("Registry", main);
}

function agentBlock(doc) {
  const summary = agentSummary(doc.manifest);
  const model = summary.modelId === null || summary.modelId === ""
    ? ""
    : `<p id="agent-model">${escapeHtml(summary.modelId)}</p>\n`;
  const tools = summary.tools.map((name) => `<li>${escapeHtml(name)}</li>`).join("");
  const hooks = summary.hooks.map((id) => `<li>${escapeHtml(id)}</li>`).join("");
  return `<section id="agent">
<h2>Agent</h2>
${model}<ul id="agent-tools">${tools}</ul>
<ul id="agent-hooks">${hooks}</ul>
</section>
`;
}

export function renderPackage({ doc, versions }) {
  const description = typeof doc.description === "string" ? escapeHtml(doc.description) : "";
  const readme = typeof doc.readme === "string" ? escapeHtml(doc.readme) : "";
  const install = escapeHtml(`manifold-registry install ${doc.name}@${doc.version} --out <dir>`);
  const agent = doc.agent === true ? agentBlock(doc) : "";
  const rows = versions.map((version) => {
    const current = version === doc.version ? ` aria-current="page"` : "";
    return `<li><a href="${escapeHtml(packagePath(doc.name, version))}"${current}>${escapeHtml(version)}</a></li>`;
  });
  const main = `<h1 id="package-name">${escapeHtml(doc.name)}</h1>
<p id="package-version">${escapeHtml(doc.version)}</p>
<p id="package-description">${description}</p>
<pre id="install-command">${install}</pre>
${agent}<pre id="readme">${readme}</pre>
<ul id="versions">
${rows.join("\n")}
</ul>`;
  return documentPage(`${doc.name}@${doc.version}`, main);
}

export function renderPublish({ error } = {}) {
  const err = error === undefined ? "" : `<p id="error">${escapeHtml(error)}</p>\n`;
  const main = `<form id="publish-form" action="/publish" method="post" enctype="multipart/form-data">
<label for="token">Token</label>
<input id="token" type="password" name="token" autocomplete="off" required>
<label for="tarball">Tarball</label>
<input id="tarball" type="file" name="tarball" accept=".tgz,application/gzip" required>
<button type="submit">Publish</button>
</form>
${err}<pre id="cli-publish">manifold-registry publish [dir]</pre>`;
  return documentPage("Publish", main);
}

export function renderNotice(error) {
  return documentPage("Registry", `<p id="error">${escapeHtml(error)}</p>`);
}
```

Create `registry/src/registry.css` with exactly this text, including the final newline:

```css
body {
  font: 16px/1.45 ui-sans-serif, system-ui, sans-serif;
  margin: 1.5rem auto;
  max-width: 64rem;
  color: #1a1a1a;
  background: #fff;
}
header {
  display: flex;
  gap: 1rem;
  margin-bottom: 1.5rem;
}
pre {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
input, button {
  font: inherit;
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test registry/test/web.test.js`

Expected: PASS. 11 tests, 0 failures.

- [ ] **Step 5: Commit**

```bash
git add registry/src/web.js registry/src/registry.css registry/test/web.test.js
git commit -m "feat: render registry search, package, and publish pages"
```

---

### Task 3: HTTP handler and multipart publish

**Files:**
- Modify: `registry/src/web.js`
- Modify: `registry/test/web.test.js`

**Interfaces:**
- Consumes:
  - Task 2 renderers
  - `splitRawUrl(rawUrl)` from `./http.js`, returning `{ segments: string[], query: URLSearchParams }`. `"/package/@manifold%2Fhooks".split` shape is `["", "package", "@manifold%2Fhooks"]`. `"/".split` shape is `["", ""]`. `"/v1/packages"` has `segments[1] === "v1"`.
  - `parsePackageName(rawSegment)` from `./names.js`
  - `WebCtx.publishGzip(db, dataDir, token, gzipBytes)`
- Produces: `handleWeb(req, res, ctx)` returns a promise of `false` for `/v1` and `/v1/*` without calling `req.resume()` and without reading the body. Every other path returns `true` after `res.end`. `req.headers` uses Node's lowercased names. `req` is an async iterable of body chunks for `POST /publish` only. Other finished responses call `req.resume()`.

Routing:

| Method and path | Result |
| --- | --- |
| `GET /` and `GET /?q=` | 200 search page. Missing `q` is `""`. `q` is `query.get("q")`, not trimmed. The first value wins. |
| `GET /package/:name` | `readPackagePage(db, name, undefined)` |
| `GET /package/:name/:version` | `readPackagePage(db, name, decodedVersion)`, including the segment `latest`. The page prints `doc.version`. |
| `GET /publish` | 200 empty form. The query string is ignored. The token input has no `value` attribute. |
| `POST /publish` | multipart, then `publishGzip(db, dataDir, token, gzipBytes)` |
| `GET /registry.css` | 200 `text/css; charset=utf-8`, no `Content-Security-Policy` |
| Known path, other method | 405 notice `method not allowed`. `Allow` is `GET` for `/`, `/package/:name`, `/package/:name/:version`, and `/registry.css`. `Allow` is `GET, POST` for `/publish`. |
| Any other non-`/v1` path, including a trailing slash | 404 notice `not found` |

A `%ZZ` version segment is 400 notice `bad path`. A name `parsePackageName` rejects is the thrown status and message, which is 400 `invalid name`. A reader result whose `status` is not 200 is the notice page at that status. A throw from `searchPackages` or `readPackagePage` is 500 notice `internal error`.

HTML responses set `Content-Type: text/html; charset=utf-8`, `Content-Security-Policy: default-src 'none'; style-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`, `Cache-Control: no-store`, and `Content-Length` to the UTF-8 byte length. They set no `Set-Cookie`. The stylesheet sets `Content-Type`, `X-Content-Type-Options: nosniff`, `Cache-Control: no-store`, and `Content-Length`. It does not set `Content-Security-Policy`.

`POST /publish` reads a body only for that request. `Content-Length` greater than `20971520 + 65536` is 413 `tarball exceeds 20 MiB` with `req.resume()` and no `publishGzip` call. Otherwise the stream stops at `20971520 + 65536 + 1` bytes; crossing that cap is the same 413. The content type must be `multipart/form-data` with one boundary parameter. The boundary may be quoted. Parts split on CRLF + `--` + boundary. `Content-Transfer-Encoding`, a missing name, a duplicate name, or any name other than `token` and `tarball` is 400 `malformed form`. The filename parameter is ignored. `token` is fatal UTF-8, is not trimmed, and is `400 malformed form` when longer than 4096 bytes or invalid UTF-8. Zero bytes is `400 token is required`. `tarball` of zero bytes is `400 tarball is required`. More than `20971520` bytes is `413 tarball exceeds 20 MiB`. A body that is not a well-formed multipart document is `400 malformed form`. Those errors render `renderPublish` and do not call `publishGzip`.

When both fields pass, call `publishGzip(ctx.db, ctx.dataDir, token, gzipBytes)`. `{ status: 201, name: string, version: string }` whose `packagePath(name, version)` matches `^/package/[A-Za-z0-9@%._~-]+/[A-Za-z0-9%._~-]+$` is `303` with `Location` set to that path, `Content-Length: 0`, and an empty body. `{ status: integer 400–599, error: string }` renders the publish page at that status. A throw, any other result, or a location that fails the pattern is 500 publish page with `#error` text `publish failed`. `303` is the only success response. The location is a path. It does not contain the token.

- [ ] **Step 1: Write the failing test**

Replace `registry/test/web.test.js` with:

```javascript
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
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test registry/test/web.test.js`

Expected: FAIL. The error includes `does not provide an export named 'handleWeb'`.

- [ ] **Step 3: Write the minimal implementation**

Replace `registry/src/web.js` with:

```javascript
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { splitRawUrl } from "./http.js";
import { parsePackageName } from "./names.js";

const STYLESHEET = readFileSync(fileURLToPath(new URL("./registry.css", import.meta.url)), "utf8");

const TARBALL_MAX = 20971520;
const BODY_CAP = TARBALL_MAX + 65536;
const CSP = "default-src 'none'; style-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";
const LOCATION_PATH = /^\/package\/[A-Za-z0-9@%._~-]+\/[A-Za-z0-9%._~-]+$/;

export function escapeHtml(value) {
  return String(value)
    .replaceAll("\u0000", "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function encodePackageName(name) {
  return encodeURIComponent(name).replaceAll("%40", "@");
}

export function packagePath(name, version) {
  const base = `/package/${encodePackageName(name)}`;
  if (version === undefined) return base;
  return `${base}/${encodeURIComponent(version)}`;
}

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function agentSummary(manifest) {
  if (!isPlainObject(manifest)) return { modelId: null, tools: [], hooks: [] };
  const modelId = isPlainObject(manifest.model) && typeof manifest.model.id === "string"
    ? manifest.model.id
    : null;
  const tools = isPlainObject(manifest.tools) ? Object.keys(manifest.tools) : [];
  const hooks = [];
  if (Array.isArray(manifest.hooks)) {
    for (const hook of manifest.hooks) {
      if (isPlainObject(hook) && typeof hook.id === "string") hooks.push(hook.id);
    }
  }
  return { modelId, tools, hooks };
}

function documentPage(title, main) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${escapeHtml(title)}</title>
<link rel="stylesheet" href="/registry.css">
</head>
<body>
<header>
<a href="/">Registry</a>
<a href="/publish">Publish</a>
</header>
<main>
${main}
</main>
</body>
</html>
`;
}

export function renderSearch({ q, packages }) {
  const items = [];
  for (const hit of packages) {
    if (!hit || typeof hit.name !== "string") continue;
    const version = typeof hit.version === "string" ? escapeHtml(hit.version) : "";
    const description = typeof hit.description === "string" ? escapeHtml(hit.description) : "";
    items.push(`<li><a href="${escapeHtml(packagePath(hit.name))}">${escapeHtml(hit.name)}</a> <span>${version}</span><p>${description}</p></li>`);
  }
  const list = items.length === 0
    ? `<ul id="packages"></ul>`
    : `<ul id="packages">\n${items.join("\n")}\n</ul>`;
  const main = `<form id="search-form" action="/" method="get">
<label for="q">Search</label>
<input id="q" type="search" name="q" value="${escapeHtml(q)}">
<button type="submit">Search</button>
</form>
${list}`;
  return documentPage("Registry", main);
}

function agentBlock(doc) {
  const summary = agentSummary(doc.manifest);
  const model = summary.modelId === null || summary.modelId === ""
    ? ""
    : `<p id="agent-model">${escapeHtml(summary.modelId)}</p>\n`;
  const tools = summary.tools.map((name) => `<li>${escapeHtml(name)}</li>`).join("");
  const hooks = summary.hooks.map((id) => `<li>${escapeHtml(id)}</li>`).join("");
  return `<section id="agent">
<h2>Agent</h2>
${model}<ul id="agent-tools">${tools}</ul>
<ul id="agent-hooks">${hooks}</ul>
</section>
`;
}

export function renderPackage({ doc, versions }) {
  const description = typeof doc.description === "string" ? escapeHtml(doc.description) : "";
  const readme = typeof doc.readme === "string" ? escapeHtml(doc.readme) : "";
  const install = escapeHtml(`manifold-registry install ${doc.name}@${doc.version} --out <dir>`);
  const agent = doc.agent === true ? agentBlock(doc) : "";
  const rows = versions.map((version) => {
    const current = version === doc.version ? ` aria-current="page"` : "";
    return `<li><a href="${escapeHtml(packagePath(doc.name, version))}"${current}>${escapeHtml(version)}</a></li>`;
  });
  const main = `<h1 id="package-name">${escapeHtml(doc.name)}</h1>
<p id="package-version">${escapeHtml(doc.version)}</p>
<p id="package-description">${description}</p>
<pre id="install-command">${install}</pre>
${agent}<pre id="readme">${readme}</pre>
<ul id="versions">
${rows.join("\n")}
</ul>`;
  return documentPage(`${doc.name}@${doc.version}`, main);
}

export function renderPublish({ error } = {}) {
  const err = error === undefined ? "" : `<p id="error">${escapeHtml(error)}</p>\n`;
  const main = `<form id="publish-form" action="/publish" method="post" enctype="multipart/form-data">
<label for="token">Token</label>
<input id="token" type="password" name="token" autocomplete="off" required>
<label for="tarball">Tarball</label>
<input id="tarball" type="file" name="tarball" accept=".tgz,application/gzip" required>
<button type="submit">Publish</button>
</form>
${err}<pre id="cli-publish">manifold-registry publish [dir]</pre>`;
  return documentPage("Publish", main);
}

export function renderNotice(error) {
  return documentPage("Registry", `<p id="error">${escapeHtml(error)}</p>`);
}

function sendHtml(res, status, html) {
  const body = Buffer.from(html, "utf8");
  res.statusCode = status;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Content-Security-Policy", CSP);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Length", String(body.length));
  res.end(body);
  return true;
}

function sendCss(res) {
  const body = Buffer.from(STYLESHEET, "utf8");
  res.statusCode = 200;
  res.setHeader("Content-Type", "text/css; charset=utf-8");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Length", String(body.length));
  res.end(body);
  return true;
}

function drain(req) {
  if (typeof req.resume === "function") req.resume();
}

function headerValue(req, name) {
  const value = req.headers?.[name.toLowerCase()];
  if (Array.isArray(value)) return value.length === 1 ? value[0] : undefined;
  return typeof value === "string" ? value : undefined;
}

function readBoundary(contentType) {
  if (typeof contentType !== "string") return null;
  const parts = contentType.split(";");
  if (parts[0].trim().toLowerCase() !== "multipart/form-data") return null;
  let boundary = null;
  for (const piece of parts.slice(1)) {
    const eq = piece.indexOf("=");
    if (eq === -1) return null;
    const key = piece.slice(0, eq).trim().toLowerCase();
    let value = piece.slice(eq + 1).trim();
    if (value.startsWith('"')) {
      if (!value.endsWith('"') || value.length < 2) return null;
      value = value.slice(1, -1).replace(/\\(.)/g, "$1");
    }
    if (key === "boundary") {
      if (boundary !== null) return null;
      boundary = value;
    }
  }
  if (boundary === null || boundary.length === 0 || boundary.length > 70) return null;
  if (/[\r\n]/.test(boundary)) return null;
  return boundary;
}

function parseParams(rest) {
  const params = new Map();
  let i = 0;
  while (i < rest.length) {
    while (i < rest.length && (rest[i] === ";" || rest[i] === " " || rest[i] === "\t")) i++;
    if (i >= rest.length) break;
    const eq = rest.indexOf("=", i);
    if (eq === -1) return null;
    const key = rest.slice(i, eq).trim().toLowerCase();
    if (!key) return null;
    i = eq + 1;
    let val = "";
    if (rest[i] === '"') {
      i++;
      while (i < rest.length && rest[i] !== '"') {
        if (rest[i] === "\\") {
          i++;
          if (i >= rest.length) return null;
        }
        val += rest[i];
        i++;
      }
      if (rest[i] !== '"') return null;
      i++;
    } else {
      const end = rest.indexOf(";", i);
      val = (end === -1 ? rest.slice(i) : rest.slice(i, end)).trim();
      i = end === -1 ? rest.length : end;
    }
    if (params.has(key)) return null;
    params.set(key, val);
  }
  return params;
}

class FormError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function parseMultipart(buf, boundary) {
  const marker = Buffer.from(`--${boundary}`);
  const crlf = Buffer.from("\r\n");
  if (buf.length < marker.length || !buf.subarray(0, marker.length).equals(marker)) {
    throw new FormError(400, "malformed form");
  }
  let pos = marker.length;
  if (buf.subarray(pos, pos + 2).equals(Buffer.from("--"))) {
    throw new FormError(400, "malformed form");
  }
  if (!buf.subarray(pos, pos + 2).equals(crlf)) throw new FormError(400, "malformed form");
  pos += 2;
  const delim = Buffer.from(`\r\n--${boundary}`);
  const fields = new Map();
  let closed = false;
  while (!closed) {
    const at = buf.indexOf(delim, pos);
    if (at === -1) throw new FormError(400, "malformed form");
    const part = buf.subarray(pos, at);
    pos = at + delim.length;
    const splitAt = part.indexOf(Buffer.from("\r\n\r\n"));
    if (splitAt === -1) throw new FormError(400, "malformed form");
    const headerText = part.subarray(0, splitAt).toString("latin1");
    const body = part.subarray(splitAt + 4);
    if (headerText.length === 0) throw new FormError(400, "malformed form");
    const headers = new Map();
    for (const line of headerText.split("\r\n")) {
      const colon = line.indexOf(":");
      if (colon <= 0) throw new FormError(400, "malformed form");
      const name = line.slice(0, colon).trim().toLowerCase();
      const value = line.slice(colon + 1).trim();
      if (!name || headers.has(name)) throw new FormError(400, "malformed form");
      headers.set(name, value);
    }
    if (headers.has("content-transfer-encoding")) throw new FormError(400, "malformed form");
    const disposition = headers.get("content-disposition");
    if (!disposition) throw new FormError(400, "malformed form");
    const semi = disposition.indexOf(";");
    const kind = (semi === -1 ? disposition : disposition.slice(0, semi)).trim().toLowerCase();
    if (kind !== "form-data") throw new FormError(400, "malformed form");
    const params = parseParams(semi === -1 ? "" : disposition.slice(semi + 1));
    if (!params || !params.has("name")) throw new FormError(400, "malformed form");
    const field = params.get("name");
    if (field !== "token" && field !== "tarball") throw new FormError(400, "malformed form");
    if (fields.has(field)) throw new FormError(400, "malformed form");
    fields.set(field, body);
    if (buf.subarray(pos, pos + 2).equals(Buffer.from("--"))) {
      pos += 2;
      if (buf.subarray(pos, pos + 2).equals(crlf)) pos += 2;
      if (pos !== buf.length) throw new FormError(400, "malformed form");
      closed = true;
    } else if (buf.subarray(pos, pos + 2).equals(crlf)) {
      pos += 2;
    } else {
      throw new FormError(400, "malformed form");
    }
  }
  if (!fields.has("token")) throw new FormError(400, "token is required");
  const tokenBytes = fields.get("token");
  if (tokenBytes.length > 4096) throw new FormError(400, "malformed form");
  let token;
  try {
    token = new TextDecoder("utf-8", { fatal: true }).decode(tokenBytes);
  } catch {
    throw new FormError(400, "malformed form");
  }
  if (token.length === 0) throw new FormError(400, "token is required");
  if (!fields.has("tarball")) throw new FormError(400, "tarball is required");
  const gzipBytes = fields.get("tarball");
  if (gzipBytes.length === 0) throw new FormError(400, "tarball is required");
  if (gzipBytes.length > TARBALL_MAX) throw new FormError(413, "tarball exceeds 20 MiB");
  return { token, gzipBytes };
}

async function readLimited(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > BODY_CAP) {
      drain(req);
      return null;
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

function finishPublish(res, status, error) {
  return sendHtml(res, status, renderPublish({ error }));
}

function sendRedirect(res, location) {
  res.statusCode = 303;
  res.setHeader("Location", location);
  res.setHeader("Content-Length", "0");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.end();
  return true;
}

async function publishRequest(req, res, ctx) {
  const declared = headerValue(req, "content-length");
  if (declared !== undefined && /^\d+$/.test(declared) && Number(declared) > BODY_CAP) {
    drain(req);
    return finishPublish(res, 413, "tarball exceeds 20 MiB");
  }
  const body = await readLimited(req);
  if (body === null) return finishPublish(res, 413, "tarball exceeds 20 MiB");
  const boundary = readBoundary(headerValue(req, "content-type"));
  if (boundary === null) return finishPublish(res, 400, "malformed form");
  let parsed;
  try {
    parsed = parseMultipart(body, boundary);
  } catch (err) {
    if (err instanceof FormError) return finishPublish(res, err.status, err.message);
    return finishPublish(res, 400, "malformed form");
  }
  let result;
  try {
    result = ctx.publishGzip(ctx.db, ctx.dataDir, parsed.token, parsed.gzipBytes);
  } catch {
    return finishPublish(res, 500, "publish failed");
  }
  if (result && result.status === 201 && typeof result.name === "string" && typeof result.version === "string") {
    const location = packagePath(result.name, result.version);
    if (LOCATION_PATH.test(location)) return sendRedirect(res, location);
  }
  if (result && Number.isInteger(result.status) && result.status >= 400 && result.status <= 599 && typeof result.error === "string") {
    return finishPublish(res, result.status, result.error);
  }
  return finishPublish(res, 500, "publish failed");
}

function sendMethodNotAllowed(res, allow) {
  res.setHeader("Allow", allow);
  return sendHtml(res, 405, renderNotice("method not allowed"));
}

function pageFromReader(page) {
  if (!page || page.status !== 200) {
    const status = page && Number.isInteger(page.status) && page.status >= 400 && page.status <= 599
      ? page.status
      : 500;
    const error = page && typeof page.error === "string" ? page.error : "internal error";
    return { ok: false, status, error };
  }
  if (!page.doc || !Array.isArray(page.versions)) {
    return { ok: false, status: 500, error: "internal error" };
  }
  return { ok: true, page };
}

async function packageRequest(req, res, ctx, segments) {
  if (req.method !== "GET") {
    drain(req);
    return sendMethodNotAllowed(res, "GET");
  }
  drain(req);
  let name;
  try {
    name = parsePackageName(segments[2]);
  } catch (err) {
    const status = err && Number.isInteger(err.status) && err.status >= 400 && err.status <= 599 ? err.status : 400;
    const error = err && typeof err.message === "string" && err.message ? err.message : "invalid name";
    return sendHtml(res, status, renderNotice(error));
  }
  let version;
  if (segments.length === 4) {
    try {
      version = decodeURIComponent(segments[3]);
    } catch {
      return sendHtml(res, 400, renderNotice("bad path"));
    }
  }
  let page;
  try {
    page = ctx.readPackagePage(ctx.db, name, version);
  } catch {
    return sendHtml(res, 500, renderNotice("internal error"));
  }
  const parsed = pageFromReader(page);
  if (!parsed.ok) return sendHtml(res, parsed.status, renderNotice(parsed.error));
  return sendHtml(res, 200, renderPackage({ doc: parsed.page.doc, versions: parsed.page.versions }));
}

export async function handleWeb(req, res, ctx) {
  const rawUrl = typeof req.url === "string" ? req.url : "/";
  let segments;
  let query;
  try {
    const split = splitRawUrl(rawUrl);
    segments = split.segments;
    query = split.query;
    if (!Array.isArray(segments) || typeof query?.get !== "function") throw new Error("bad split");
  } catch {
    drain(req);
    return sendHtml(res, 400, renderNotice("bad path"));
  }
  if (segments[1] === "v1") return false;

  const method = req.method;
  if (segments.length === 2 && segments[1] === "") {
    if (method !== "GET") {
      drain(req);
      return sendMethodNotAllowed(res, "GET");
    }
    drain(req);
    const q = query.get("q") ?? "";
    let found;
    try {
      found = ctx.searchPackages(ctx.db, q);
    } catch {
      return sendHtml(res, 500, renderNotice("internal error"));
    }
    if (!found || !Array.isArray(found.packages)) return sendHtml(res, 500, renderNotice("internal error"));
    return sendHtml(res, 200, renderSearch({ q, packages: found.packages }));
  }

  if (segments.length === 2 && segments[1] === "publish") {
    if (method === "GET") {
      drain(req);
      return sendHtml(res, 200, renderPublish({}));
    }
    if (method === "POST") return publishRequest(req, res, ctx);
    drain(req);
    return sendMethodNotAllowed(res, "GET, POST");
  }

  if (segments.length === 2 && segments[1] === "registry.css") {
    if (method !== "GET") {
      drain(req);
      return sendMethodNotAllowed(res, "GET");
    }
    drain(req);
    return sendCss(res);
  }

  if (
    segments[1] === "package"
    && typeof segments[2] === "string"
    && segments[2] !== ""
    && (segments.length === 3 || (segments.length === 4 && segments[3] !== ""))
  ) {
    return packageRequest(req, res, ctx, segments);
  }

  drain(req);
  return sendHtml(res, 404, renderNotice("not found"));
}
```

Leave `registry/src/registry.css` as Task 2 wrote it. `handleWeb` reads that file once through the `STYLESHEET` constant at import.

- [ ] **Step 4: Run the test to verify it passes**

Run: `node --test registry/test/web.test.js`

Expected: PASS. 32 tests, 0 failures.

This step imports `./http.js` and `./names.js`. If the error is `Cannot find module` for either file, the server part has not exported `splitRawUrl` and `parsePackageName` yet. Do not copy those functions into `web.js`, do not import `server.js`, and do not listen on a port.

- [ ] **Step 5: Commit**

```bash
git add registry/src/web.js registry/test/web.test.js
git commit -m "feat: serve registry HTML and the multipart publish form"
```
