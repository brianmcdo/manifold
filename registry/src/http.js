import { RegistryError } from "./errors.js";
import { LIMITS } from "./limits.js";
import { parsePackageName } from "./names.js";
import { createUser, loginUser, authenticate } from "./auth.js";
import {
  getPackageDocument,
  getVersionDocument,
  publishPackage,
  readPublishedTarball,
  searchPackages,
} from "./store.js";

export function splitRawUrl(rawUrl) {
  const mark = rawUrl.indexOf("?");
  const pathPart = mark === -1 ? rawUrl : rawUrl.slice(0, mark);
  const query = mark === -1 ? "" : rawUrl.slice(mark + 1);
  return { segments: pathPart.split("/"), query: new URLSearchParams(query) };
}

export function assertRawUrl(req) {
  if (typeof req.url === "string" && req.url.length > LIMITS.urlMax) {
    throw new RegistryError(414, "uri too long");
  }
}

export function sendJson(res, status, obj, extraHeaders = {}) {
  if (res.writableEnded) return;
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "content-length": Buffer.byteLength(body),
    ...extraHeaders,
  });
  res.end(body);
}

function isPlainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isJsonContentType(header) {
  if (typeof header !== "string") return false;
  const [type, ...params] = header.split(";").map((part) => part.trim()).filter((part) => part.length > 0);
  if (type.toLowerCase() !== "application/json") return false;
  if (params.length === 0) return true;
  return params.length === 1 && params[0].toLowerCase() === "charset=utf-8";
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const declared = req.headers["content-length"];
    if (declared !== undefined) {
      if (typeof declared !== "string" || /^[0-9]+$/.test(declared) === false) {
        reject(new RegistryError(400, "invalid content length"));
        return;
      }
      if (Number(declared) > limit) {
        reject(new RegistryError(413, "body too large"));
        return;
      }
    }
    const chunks = [];
    let total = 0;
    let failed = false;
    const fail = (err) => {
      if (failed) return;
      failed = true;
      reject(err);
    };
    req.on("data", (chunk) => {
      if (failed) return;
      total += chunk.length;
      if (total > limit) {
        fail(new RegistryError(413, "body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!failed) resolve(Buffer.concat(chunks));
    });
    req.on("error", (err) => fail(err));
  });
}

async function readJson(req, limit) {
  if (!isJsonContentType(req.headers["content-type"])) {
    throw new RegistryError(415, "content type must be application/json");
  }
  const bytes = await readBody(req, limit);
  let parsed;
  try {
    parsed = JSON.parse(bytes.toString("utf8"));
  } catch {
    throw new RegistryError(400, "invalid json");
  }
  if (!isPlainObject(parsed)) throw new RegistryError(400, "invalid json");
  return parsed;
}

function methodNotAllowed(res, allow) {
  sendJson(res, 405, { error: "method not allowed" }, { allow });
}

function decodeOnce(segment, message) {
  try {
    return decodeURIComponent(segment);
  } catch {
    throw new RegistryError(400, message);
  }
}

async function dispatch(req, res, ctx, segments, query) {
  if (segments[2] === "users" && segments.length === 3) {
    if (req.method !== "POST") return methodNotAllowed(res, "POST");
    const body = await readJson(req, LIMITS.authBodyBytes);
    sendJson(res, 201, createUser(ctx.db, body));
    return;
  }
  if (segments[2] === "login" && segments.length === 3) {
    if (req.method !== "POST") return methodNotAllowed(res, "POST");
    const body = await readJson(req, LIMITS.authBodyBytes);
    sendJson(res, 200, loginUser(ctx.db, body));
    return;
  }
  if (segments[2] === "me" && segments.length === 3) {
    if (req.method !== "GET") return methodNotAllowed(res, "GET");
    const user = authenticate(ctx.db, req.headers.authorization);
    sendJson(res, 200, { name: user.name });
    return;
  }
  if (segments[2] === "packages" && segments.length === 3) {
    if (req.method !== "GET") return methodNotAllowed(res, "GET");
    const param = query.get("q");
    sendJson(res, 200, searchPackages(ctx.db, param === null ? "" : param));
    return;
  }
  if (segments[2] === "packages" && segments.length === 4) {
    if (req.method !== "GET" && req.method !== "PUT") return methodNotAllowed(res, "GET, PUT");
    const name = parsePackageName(segments[3]);
    if (req.method === "GET") {
      const doc = getPackageDocument(ctx.db, name);
      if (!doc) {
        sendJson(res, 404, { error: "package not found" });
        return;
      }
      sendJson(res, 200, doc);
      return;
    }
    const user = authenticate(ctx.db, req.headers.authorization);
    const body = await readJson(req, LIMITS.publishBodyBytes);
    sendJson(res, 201, publishPackage(ctx.db, ctx.dataDir, user, name, body));
    return;
  }
  if (segments[2] === "packages" && segments.length === 5) {
    if (req.method !== "GET") return methodNotAllowed(res, "GET");
    const name = parsePackageName(segments[3]);
    const version = decodeOnce(segments[4], "invalid version");
    const doc = getVersionDocument(ctx.db, name, version);
    if (!doc) {
      const pkg = getPackageDocument(ctx.db, name);
      sendJson(res, 404, { error: pkg ? "version not found" : "package not found" });
      return;
    }
    sendJson(res, 200, doc);
    return;
  }
  if (segments[2] === "packages" && segments.length === 6 && segments[4] === "-") {
    if (req.method !== "GET") return methodNotAllowed(res, "GET");
    const name = parsePackageName(segments[3]);
    if (/%2f/i.test(segments[5])) throw new RegistryError(400, "invalid tarball name");
    const filename = decodeOnce(segments[5], "invalid tarball name");
    const bytes = readPublishedTarball(ctx.db, ctx.dataDir, name, filename);
    if (res.writableEnded) return;
    res.writeHead(200, {
      "content-type": "application/gzip",
      "content-length": bytes.length,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    });
    res.end(bytes);
    return;
  }
  sendJson(res, 404, { error: "not found" });
}

export async function handleApi(req, res, ctx) {
  try {
    assertRawUrl(req);
  } catch (err) {
    if (err instanceof RegistryError) {
      sendJson(res, err.status, { error: err.message });
      return true;
    }
    throw err;
  }
  const raw = typeof req.url === "string" ? req.url : "/";
  const { segments, query } = splitRawUrl(raw);
  if (segments[1] !== "v1") return false;
  try {
    await dispatch(req, res, ctx, segments, query);
  } catch (err) {
    if (err instanceof RegistryError) {
      if (err.empty) {
        if (!res.writableEnded) {
          res.writeHead(err.status, {
            "cache-control": "no-store",
            "x-content-type-options": "nosniff",
            "content-length": "0",
          });
          res.end();
        }
      } else {
        sendJson(res, err.status, { error: err.message });
      }
    } else {
      const code = err.code || err.name || "Error";
      process.stderr.write(`registry: ${code}\n`);
      sendJson(res, 500, { error: "internal error" });
    }
  }
  return true;
}
