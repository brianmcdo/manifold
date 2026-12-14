# Registry web

Research contract for the server-rendered HTML. Storage, auth, tarball checks, and the JSON routes are `docs/research/registry-server.md`. Packing, extracting, and the `manifold-registry` binary are `docs/research/registry-cli.md`. This file owns routes, page structure, escaping, the publish form, and the agent summary.

Sources, which stay unchanged:

- `docs/swarm/02-registry-brief.md` — pages, the JSON API, and the v1 bar.
- `spec/schema/manifest.schema.json` — agent `name`, `model.id`, `tools` as an object, `hooks[]` as `{ id, package, on }`.
- `citation-researcher/manifest.json` — the agent page must show model id `gpt-4o-mini`, tool name `citations`, and hook ids `compact`, `redact-secrets`, `log-tool`, `check-output`, in that order.
- `hooks/package.json` — the library page must show the name `@manifold/hooks`.

The JSON API in the brief is the only HTTP API. This UI does not add a JSON route.

## 1. What v1 does

One Node process serves the HTML and the JSON API. The HTML is rendered on the server. There is one stylesheet, no client framework, and no frontend build.

`GET /` shows a search box and a list of packages. An empty query lists whatever the search function returns for an empty `q` (recent packages, in that function's order). A non-empty `q` lists the search hits in that same order. Each hit is the package name, linking to its latest page, plus the hit's version and description.

`GET /package/:name` shows one package at its latest version. `GET /package/:name/:version` shows that version. `version` may be the literal `latest`; the page still prints the concrete semver. Both pages show:

- the package name
- the description
- the concrete version
- the install command `manifold-registry install <name>@<version> --out <dir>`
- the readme as escaped text inside `<pre>`
- the version list, newest semver first, each version linking to its own page

When the stored document says the package is an agent, the page also shows the manifest model id, the tool names, and the hook ids. A library page shows the package name and has no agent block. `@manifold/hooks` is the library the v1 bar opens. `citation-researcher` is the agent.

`GET /publish` shows a form with a token and a `.tgz` file, and the static command `manifold-registry publish [dir]`. A successful submit publishes that gzipped tarball and sends the browser to the new version's package page. A failed submit shows the form again with the error text.

`GET /registry.css` is the stylesheet.

Every publisher-controlled string is escaped before it is placed in HTML. The readme is not parsed as Markdown or HTML.

## 2. What v1 does not do

- No second JSON API, and no HTML body on `/v1/*`.
- No client framework, bundler, module script, or inline `<script>`.
- No Markdown, sanitizer, or rendered-HTML readme. The readme is text in `<pre>`.
- No directory upload and no packing. The form accepts one already-built gzipped tarball. The CLI packs a directory.
- No cookie session, account page, or CSRF token. The token is a form field, not a cookie.
- No download counter, stars, dependents, unpublish button, or version-reuse control.
- No edit of manifest pins, and no run of the agent, its tools, or its hooks.
- No display of the prompt, goals, input schema, output schema, author, license, keywords, integrity, or raw manifest. The agent block is model id, tool names, and hook ids.
- No npm website compatibility and no proxy to registry.npmjs.org.
- No pagination. The list is whatever the search function returned.
- No semver sort in the renderer. The server returns versions newest-first.
- No files served from the data directory. Package bytes stay on the JSON download route.

## 3. Stack, and why

Plain JavaScript, ESM, Node `>=22.13`, same process and same `registry/package.json` as the API. `"type": "module"`. No TypeScript and no compile step. Tests are `node --test`.

The pages are four documents and one escape function, so the renderer is string concatenation in `registry/src/web.js`. A template package would be a dependency with nothing to compile. The stylesheet is a static file read from disk and served at `/registry.css`. `node:http` is the server. The web module does not open a socket itself and does not open SQLite; the server passes the database and three synchronous functions in.

Objection. The brief says the publish form posts to the publish API. That API is `PUT /v1/packages/:name` with an `Authorization` bearer header and a JSON body of metadata plus a base64 tarball. A page with no client script cannot send PUT, cannot set that header, and cannot know `:name` before the archive is read. Replacement: `POST /publish` is `multipart/form-data` with the two fields below. The handler passes the token and the gzip bytes to `publishGzip`, which applies the same acceptance rules as `PUT /v1/packages/:name`. The JSON route is unchanged and remains the CLI's publish API. `POST /publish` returns HTML or a redirect, never the JSON document.

The web adds no npm dependency. Node has no multipart parser; `web.js` contains a short one restricted to this form. `busboy` and a browser-side tar parser are both larger than that.

## 4. Exact interfaces other projects rely on

### 4.1 Routes

`handleWeb` takes a Node request and finishes the response for every path except `/v1` and `/v1/*`, where it returns `false` without reading the body. The server calls it before the JSON router.

Path and query parsing use `new URL(req.url, "http://127.0.0.1")`. The pathname is split on `/`. Each segment is decoded once with `decodeURIComponent`. A second decode is not performed. A `%` sequence that throws is HTTP 400 and the text `bad path`.

Scoped names are one segment. `/package/@manifold%2Fhooks` and `/package/%40manifold%2Fhooks` both decode to the name `@manifold/hooks`. Generated links use `encodePackageName`, which matches the brief's API example `@manifold%2Fhooks`.

| Method and path | Status | Body |
| --- | --- | --- |
| `GET /` | 200 | Search page. `q` missing passes `""` to search. |
| `GET /?q=<text>` | 200 | Same page. `q` is the first query value, decoded by `URLSearchParams`, not trimmed. |
| `GET /package/:name` | 200, or the reader status | Latest version page. Calls `readPackagePage(db, name, undefined)`. |
| `GET /package/:name/:version` | 200, or the reader status | That version, including the segment `latest`. Calls `readPackagePage(db, name, version)`. |
| `GET /publish` | 200 | Empty form. The query string is ignored. The token field is empty. |
| `POST /publish` | 303, or an error status | Multipart form. Section 4.5. |
| `GET /registry.css` | 200 | The stylesheet. `Content-Type: text/css; charset=utf-8`. |
| Known path, other method | 405 | `Allow` set as below. Body is the notice page, text `method not allowed`. |
| Any other path not under `/v1` | 404 | Notice page, text `not found`. |

`Allow` values: `/` is `GET`; `/publish` is `GET, POST`; `/package/:name` and `/package/:name/:version` are `GET`; `/registry.css` is `GET`.

A trailing slash does not match. `/package/citation-researcher/` is the 404 page. There is no redirect from `/package/:name` to a versioned URL. Both URLs render the same template. The version printed on the page is `doc.version`, the concrete semver, including when the path segment was `latest` or absent.

Responses that are not `POST /publish` call `req.resume()` and do not read the body.

HTML responses use:

```text
Content-Type: text/html; charset=utf-8
Content-Security-Policy: default-src 'none'; style-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'
X-Content-Type-Options: nosniff
Cache-Control: no-store
```

`Content-Length` is the UTF-8 byte length. HTML sets no `Set-Cookie`. The stylesheet response sets `Content-Type`, `X-Content-Type-Options: nosniff`, `Cache-Control: no-store`, and `Content-Length`. It does not set `Content-Security-Policy`.

A reader or publisher failure uses the status and `error` string from that function. The package template is not rendered. The body is the notice page, or the publish form when the failure is a publish submit.

### 4.2 Document shell

Every HTML response is this document. `TITLE` and `MAIN` are the only interpolated parts. The header links are static. Attribute values are double-quoted.

```html
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>TITLE</title>
<link rel="stylesheet" href="/registry.css">
</head>
<body>
<header>
<a href="/">Registry</a>
<a href="/publish">Publish</a>
</header>
<main>
MAIN
</main>
</body>
</html>
```

Titles, as text content after escaping:

| Page | Title text |
| --- | --- |
| Search, notice, 405 | `Registry` |
| Package | `<name>@<version>` from `doc.name` and `doc.version` |
| Publish | `Publish` |

Newlines between tags are allowed. Inside `<pre id="readme">`, `<pre id="install-command">`, and `<pre id="cli-publish">` the characters are exactly the escaped string and nothing else.

### 4.3 Search page

`MAIN` for `GET /`:

```html
<form id="search-form" action="/" method="get">
<label for="q">Search</label>
<input id="q" type="search" name="q" value="">
<button type="submit">Search</button>
</form>
<ul id="packages">
<li><a href="/package/citation-researcher">citation-researcher</a> <span>1.0.0</span><p>Answer a question with citation-backed findings.</p></li>
</ul>
```

`value` is `escapeHtml(q)`. Each hit whose `name` is a string becomes one `<li>` in array order. The href is `escapeHtml(packagePath(hit.name))`. The link text is `escapeHtml(hit.name)`. The span is `escapeHtml(hit.version)` when `version` is a string, otherwise empty. The paragraph is `escapeHtml(hit.description)` when `description` is a string, otherwise empty. `keywords` and `updated` are not rendered. An empty `packages` array is `<ul id="packages"></ul>`.

`id="search"` is not required. The landmarks a test uses are `id="search-form"`, `name="q"`, and `id="packages"`.

### 4.4 Package page

`MAIN` when `doc.agent === true`:

```html
<h1 id="package-name">citation-researcher</h1>
<p id="package-version">1.0.0</p>
<p id="package-description">Answer a question with citation-backed findings.</p>
<pre id="install-command">manifold-registry install citation-researcher@1.0.0 --out &lt;dir&gt;</pre>
<section id="agent">
<h2>Agent</h2>
<p id="agent-model">gpt-4o-mini</p>
<ul id="agent-tools"><li>citations</li></ul>
<ul id="agent-hooks"><li>compact</li><li>redact-secrets</li><li>log-tool</li><li>check-output</li></ul>
</section>
<pre id="readme"># Citation researcher
</pre>
<ul id="versions">
<li><a href="/package/citation-researcher/1.0.0" aria-current="page">1.0.0</a></li>
</ul>
```

The library page for `@manifold/hooks` uses the same template without `<section id="agent">` and every id that starts with `agent`. The install command text is `manifold-registry install @manifold/hooks@1.0.0 --out <dir>` before escaping, so the HTML contains `@manifold/hooks@1.0.0` and `&lt;dir&gt;`. The hooks description in `hooks/package.json` names the four hook ids; a library assertion checks the absence of `id="agent"`, not the absence of those words.

Field rules:

| Element | Text |
| --- | --- |
| `#package-name` | `doc.name` |
| `#package-version` | `doc.version`, the concrete semver |
| `#package-description` | `doc.description` if it is a string, otherwise empty. The element is always present. |
| `#install-command` | `manifold-registry install ${doc.name}@${doc.version} --out <dir>` then `escapeHtml` |
| `#readme` | `doc.readme` if it is a string, otherwise empty, then `escapeHtml`. Always present. Newlines stay. No `<br>`. |
| `#versions` | One `<li>` per entry of `versions`, in that order. |

Each version link's href is `escapeHtml(packagePath(doc.name, version))` and its text is `escapeHtml(version)`. The link whose version string equals `doc.version` has `aria-current="page"`. Other links do not.

`#agent` is rendered only when `doc.agent === true`. Its contents come from `agentSummary(doc.manifest)`:

- `modelId` null or `""`: omit `<p id="agent-model">`. Otherwise that paragraph's text is the model id.
- `#agent-tools`: one `<li>` per tool name, in the returned order. The `<ul>` is present when the section is present, including when the list is empty.
- `#agent-hooks`: one `<li>` per hook id, in the returned order. The `<ul>` is present on the same rule.

`<h2>Agent</h2>` is static. The page does not print `on`, tool descriptions, or package pins.

`agentSummary(manifest)`:

- A non-object, `null`, or array returns `{ modelId: null, tools: [], hooks: [] }`.
- `modelId` is `manifest.model.id` when `manifest.model` is a plain object and `id` is a string. Otherwise `null`. The string is not trimmed.
- `tools` is `Object.keys(manifest.tools)` when `manifest.tools` is a plain object. An array yields `[]`.
- `hooks` walks `manifest.hooks` when it is an array. Each plain object whose `id` is a string contributes that id, in array order. Anything else in the array is skipped. A non-array yields `[]`.

A plain object is `typeof value === "object" && value !== null && !Array.isArray(value)`.

For `citation-researcher/manifest.json` this returns model id `gpt-4o-mini`, tools `["citations"]`, and hooks `["compact", "redact-secrets", "log-tool", "check-output"]`.

### 4.5 Publish form

`GET /publish` uses this `MAIN`. `POST` failures use the same `MAIN` with the error paragraph added. The token input has no `value` attribute.

```html
<form id="publish-form" action="/publish" method="post" enctype="multipart/form-data">
<label for="token">Token</label>
<input id="token" type="password" name="token" autocomplete="off" required>
<label for="tarball">Tarball</label>
<input id="tarball" type="file" name="tarball" accept=".tgz,application/gzip" required>
<button type="submit">Publish</button>
</form>
<pre id="cli-publish">manifold-registry publish [dir]</pre>
```

On failure, insert `<p id="error">` immediately after the form. Its text is the escaped error string. The CLI line stays. The filename of the upload is not shown.

Field names are exactly `token` and `tarball`. No other field is accepted.

`POST /publish` parsing, with no npm dependency:

1. Read a body only for this request.
2. If `Content-Length` is set and is greater than `20971520 + 65536`, respond 413 with error `tarball exceeds 20 MiB` and do not call `publishGzip`. `20971520` is 20 MiB, the brief's limit on the gzipped tarball.
3. Otherwise read the stream into one `Buffer`, stopping at `20971520 + 65536 + 1` bytes. Crossing that cap is the same 413.
4. `Content-Type` must be `multipart/form-data` with a `boundary` parameter. The boundary token may be quoted. Parts are split on CRLF + `--` + boundary. A part with `Content-Transfer-Encoding` is `400` `malformed form`.
5. The `Content-Disposition` name is `token` or `tarball`. Any other name, a missing name, or a duplicate name is `400` `malformed form`.
6. `token` is the part body decoded as UTF-8. A token part longer than 4096 bytes, or invalid UTF-8, is `400` `malformed form`. A zero-length token is `400` `token is required`. The token is not trimmed.
7. `tarball` is the raw part bytes. The filename parameter is ignored and is never used as a path. Zero bytes is `400` `tarball is required`. More than `20971520` bytes is `413` `tarball exceeds 20 MiB`.
8. A body that is not a well-formed multipart document is `400` `malformed form`.

Those form errors are HTML, via the publish page. They do not call `publishGzip`.

When both fields pass, call `publishGzip(db, token, gzipBytes)`:

| Result | HTTP |
| --- | --- |
| `{ status: 201, name: string, version: string }` and `packagePath(name, version)` matches `^/package/[A-Za-z0-9@%._~-]+/[A-Za-z0-9%._~-]+$` | `303` with `Location` set to that path only, body empty |
| `{ status: <integer 400–599>, error: <string> }` | That status, publish page, `#error` text is `error` |
| A throw, a non-conforming result, or a `Location` that fails the pattern | `500`, publish page, `#error` text is `publish failed` |

`Location` is a path. It is not an absolute URL and it contains neither the token nor the tarball. `303` is the only success response. The JSON `201` body is not written to this response.

The notice page, used for 400, 404, and 405 outside the publish form, is the shell whose `MAIN` is `<p id="error">` plus the escaped message. It has no publish form and no package landmarks.

### 4.6 Escaping and links

```js
export function escapeHtml(value) {
  return String(value)
    .replaceAll("\u0000", "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
```

`&` is replaced first. U+0000 is deleted first so a NUL in a publisher string cannot truncate the document. Every dynamic text node and every dynamic attribute goes through `escapeHtml`. That includes name, version, description, readme, model id, tool names, hook ids, search query, search hit fields, version-list entries, install command, error strings, and hrefs.

```js
export function encodePackageName(name) {
  return encodeURIComponent(name).replaceAll("%40", "@");
}

export function packagePath(name, version) {
  const base = `/package/${encodePackageName(name)}`;
  if (version === undefined) return base;
  return `${base}/${encodeURIComponent(version)}`;
}
```

`encodePackageName("@manifold/hooks")` is `@manifold%2Fhooks`. `encodeURIComponent("1.0.0+build.1")` encodes `+` as `%2B`. Href attributes still pass through `escapeHtml`.

Publisher strings are not placed in `<script>`, `<style>`, unquoted attributes, CSS, or URLs except through `packagePath`. The readme's characters are not turned into links.

### 4.7 Functions

The server calls one function:

```js
/**
 * Finish HTML and stylesheet responses.
 * Return false without reading the body when the pathname is `/v1` or starts with `/v1/`.
 * Return true after `res.end` for every other path.
 *
 * @param {import("node:http").IncomingMessage} req
 * @param {import("node:http").ServerResponse} res
 * @param {WebCtx} ctx
 * @returns {Promise<boolean>}
 */
export async function handleWeb(req, res, ctx)
```

`WebCtx` is supplied by the server. The three functions are synchronous, matching `node:sqlite` `DatabaseSync`. `web.js` does not import the server module, so its tests can pass fakes.

```js
/**
 * @typedef {import("node:sqlite").DatabaseSync} Db
 *
 * @typedef {{
 *   name: string,
 *   description: string,
 *   version: string,
 *   keywords: string[],
 *   updated: string
 * }} SearchHit
 *
 * @typedef {{
 *   name: string,
 *   version: string,
 *   description: string,
 *   readme: string,
 *   agent: boolean,
 *   manifest?: object
 * }} VersionDoc
 *
 * @typedef {{
 *   db: Db,
 *   searchPackages: (db: Db, q: string) => { packages: SearchHit[] },
 *   readPackagePage: (db: Db, name: string, version: string | undefined) =>
 *     | { status: 200, doc: VersionDoc, versions: string[] }
 *     | { status: number, error: string },
 *   publishGzip: (db: Db, token: string, gzipBytes: Buffer) =>
 *     | { status: 201, name: string, version: string }
 *     | { status: number, error: string }
 * }} WebCtx
 */
```

`searchPackages` is the in-process equivalent of `GET /v1/packages?q=`. `q` empty means recent packages. The hit shape is the brief's hit shape. The page reads `name`, `description`, and `version`.

`readPackagePage` is the in-process equivalent of `GET /v1/packages/:name` and `GET /v1/packages/:name/:version`. `version` undefined means latest. `doc.version` is always the concrete semver, never the word `latest`. `versions` is every published version of that name, newest semver first, the same order as the JSON route. `manifest` is the stored `manifest.json` object when `agent` is true. `description` and `readme` are strings; the renderer also tolerates non-strings by rendering them as empty. The page does not read `author`, `license`, `keywords`, or `dist`.

`publishGzip` resolves the token with the same hash compare as `Authorization: Bearer`, builds the publish body from the gzip bytes with the same root-file read as `PUT /v1/packages/:name` (`package.json`, `manifest.json`, `README.md`), and runs that route's checks. Success is `201` plus the published `name` and `version`. Failure uses the same status and `error` string the PUT route would use for that tarball, including a second publish of the same version, a non-owner, a bad integrity the server computes, and an entry named `../escape`. The web does not compute the digest and does not unpack the archive.

Also exported for tests: `escapeHtml`, `encodePackageName`, `packagePath`, `agentSummary`, `renderSearch({ q, packages })`, `renderPackage({ doc, versions })`, `renderPublish({ error })`, `renderNotice(error)`. The render functions return the full document string. `renderPublish` omits `<p id="error">` when `error` is `undefined`.

`web.js` writes no log line. It does not log the token, the body, or request headers.

### 4.8 Stylesheet

`registry/src/registry.css` is the whole stylesheet. It contains no publisher data and no remote `url()`.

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

Loaded once at startup:

```js
readFileSync(fileURLToPath(new URL("./registry.css", import.meta.url)), "utf8")
```

## 5. Files to create

| File | Role |
| --- | --- |
| `registry/src/web.js` | `handleWeb`, escape, links, agent summary, multipart form, renderers |
| `registry/src/registry.css` | The one stylesheet, served at `/registry.css` |
| `registry/test/web.test.js` | `node:test` for HTML, escaping, and the form |

This part does not create `registry/package.json`, the server module, or the CLI. The package file is the server's, with `"type": "module"` and `"engines": { "node": ">=22.13" }`, and it must not add a frontend dependency for these files.

## 6. How it is tested, with the test commands

From the repository root:

```sh
node --test registry/test/web.test.js
```

No `npm install` is required for this file. It imports `../src/web.js` only. It does not import the server, the CLI, `citation-researcher/`, or `hooks/`. It does not call a public host, a model, or Docker.

The HTTP cases start `node:http` on `127.0.0.1` and port `0`, pass a fake `WebCtx`, and close the server in `after`. Fetch uses `redirect: "manual"` so a `303` stays visible.

`escapeHtml("a&b<c>d\"e'f")` is `a&amp;b&lt;c&gt;d&quot;e&#39;f`. A NUL in the input is absent from the output.

`renderPackage` with the agent fixture yields a document that contains `id="package-name"` with text `citation-researcher`, `id="package-version"` with text `1.0.0`, `id="agent-model"` with text `gpt-4o-mini`, `id="agent-tools"` containing `citations`, and `id="agent-hooks"` containing `compact`, `redact-secrets`, `log-tool`, and `check-output` in that order. The install pre contains `manifold-registry install citation-researcher@1.0.0 --out &lt;dir&gt;`. A readme value `<script>alert(1)</script>` appears as `&lt;script&gt;alert(1)&lt;/script&gt;` inside `<pre id="readme">`, and the raw substring `<script>` is absent. A description `a <b> & "c"` is escaped. `agentSummary` of a manifest whose `tools` value is an array returns an empty tool list and does not throw.

`renderPackage` with `{ name: "@manifold/hooks", version: "1.0.0", description: "Pure hooks for the Manifold harness: compact, redact-secrets, log-tool, check-output.", readme: "", agent: false }` contains `@manifold/hooks` and does not contain `id="agent"`.

`renderSearch({ q: "\"><script>", packages: [] })` puts the query only in the input value, escaped, and the document does not contain the raw substring `<script>`. A hit named `@manifold/hooks` links to `/package/@manifold%2Fhooks`.

Against the ephemeral server:

- `GET /` is 200, `text/html; charset=utf-8`, contains `id="search-form"` and `id="packages"`, and calls `searchPackages` with `""`.
- `GET /?q=citation` calls `searchPackages` with `citation`.
- `GET /package/citation-researcher` renders the agent fixture from `readPackagePage(db, "citation-researcher", undefined)`.
- `GET /package/@manifold%2Fhooks` calls `readPackagePage` with name `@manifold/hooks` and renders the library fixture.
- `GET /publish` contains `enctype="multipart/form-data"`, `name="token"`, `name="tarball"`, and `id="cli-publish"`, and the token string is not a `value`.
- `GET /registry.css` is 200 and `text/css; charset=utf-8`.
- `POST /` is 405 with `Allow: GET`.
- `POST /publish` built with `FormData`, fields `token` = `secret-token` and `tarball` = a small `Blob`, calls `publishGzip` with that token and those bytes, responds `303`, and `Location` is `/package/citation-researcher/1.0.0` when the fake returns `{ status: 201, name: "citation-researcher", version: "1.0.0" }`. The response body does not contain `secret-token`.
- When `publishGzip` returns `{ status: 403, error: "not the owner <b>" }`, the response is 403, contains `id="error"` and `not the owner &lt;b&gt;`, and does not contain `secret-token`.
- A tarball part larger than 20971520 bytes is 413, error `tarball exceeds 20 MiB`, and `publishGzip` is not called.
- HTML responses include the `Content-Security-Policy` in section 4.1, which has no `script-src` grant. `default-src 'none'` is what blocks scripts.

The v1 bar's step 5 is an HTTP check in the server/CLI end-to-end test, not in this file. After that test publishes the two packed directories, `GET /package/citation-researcher` contains `gpt-4o-mini` and `id="agent-model"`, and `GET /package/@manifold%2Fhooks` contains `@manifold/hooks` and does not contain `id="agent"`.

## 7. Dependencies on the other registry parts (server, web, CLI)

**Server.** The web depends on it for every byte of package data.

- Call `await handleWeb(req, res, ctx)` before the JSON router. `/v1` and `/v1/*` must fall through. Every other path is finished by `handleWeb`, including HTML 404.
- Pass `db` plus `searchPackages`, `readPackagePage`, and `publishGzip` with the signatures in section 4.7. The web runs no SQL and does not read `MANIFOLD_REGISTRY_DATA`.
- `searchPackages` matches `GET /v1/packages?q=`, including an empty `q` for recent packages, in the order the JSON route uses.
- `readPackagePage` resolves `latest` with the brief's semver rule (prerelease only when every published version is a prerelease) and returns the concrete `doc.version`. `versions` is newest-first.
- `publishGzip` is how the form reaches the PUT checks. It accepts a packed agent tarball and a packed library tarball. It rejects a second publish of the same name and version, a non-owner, a tarball that does not match the integrity it computes, and an entry named `../escape`, using the PUT route's status and `error` string.
- JSON responses stay JSON. This module never writes a `/v1` body.

The server depends on this part for the v1 bar's package pages. The landmarks in sections 4.3 and 4.4 are the assertion surface. The server does not render HTML itself.

**CLI.** No import in either direction. The page hardcodes two command lines from the brief, and the CLI keeps them working:

- `manifold-registry install <name>@<version> --out <dir>`
- `manifold-registry publish [dir]`

The CLI publishes with `PUT /v1/packages/:name`. The form does not call the CLI and does not pack a directory. A tarball produced by `manifold-registry publish` is the kind of file `POST /publish` accepts, because both paths end in the same server checks.

**Web.** The server and the end-to-end test depend on `handleWeb`, the landmarks, the form field names `token` and `tarball`, and `POST /publish` answering `303` to `packagePath(name, version)`.

This UI does not call the bootloader, the runtime, the hooks package, the citation-researcher agent, or the workflow. Those trees are fixtures for the end-to-end publish, not imports of `web.js`.

## 8. Risks

- The multipart parser is custom. A loose parser could treat a filename as a path or accept an extra part. The parser in section 4.5 keeps the upload in a `Buffer`, ignores the filename, allows only `token` and `tarball`, and caps the gzip part at 20 MiB.
- A new page field that skips `escapeHtml` is stored XSS. Publisher strings include the readme, which is shown verbatim. The `<script>` fixture in section 6 is the regression check. The content-security policy blocks scripts if a tag is ever emitted raw. `X-Content-Type-Options: nosniff` keeps a readme from being sniffed as HTML on its own response; the readme is only served inside the escaped pre.
- The token must not come back in the `303` location, the error text, a `value` attribute, or a log line. There is no cookie, so a cross-site form cannot attach a token it does not already know. Adding a cookie session would create a CSRF hole this form does not have.
- `publishGzip` returns `name` and `version` that are written into `Location`. `packagePath` percent-encodes them, and the handler refuses a location that fails the pattern in section 4.5, so a newline in a name cannot split the header.
- A stored manifest is not re-validated at render time. `agentSummary` ignores non-objects and non-string ids. A very large readme becomes a very large HTML document; v1 renders it rather than truncating it.
- Wrong `latest` on the page means `readPackagePage` sorted versions as strings. The renderer does not re-sort.
- The content-security policy forbids inline scripts. Putting a client publisher on this page means changing that header and taking back the objection in section 3. The replacement there is the form this document specifies.
