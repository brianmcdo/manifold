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
