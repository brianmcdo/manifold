import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openDatabase } from "./db.js";
import { RegistryError } from "./errors.js";
import { assertRawUrl, handleApi, sendJson } from "./http.js";
import { publishGzip, readPackagePage, searchPackages } from "./store.js";

const registryRoot = fileURLToPath(new URL("..", import.meta.url));

export function resolveDataDir(explicit) {
  if (typeof explicit === "string" && explicit.length > 0) return path.resolve(explicit);
  const env = process.env.MANIFOLD_REGISTRY_DATA;
  if (typeof env === "string" && env.length > 0) return path.resolve(env);
  return path.join(registryRoot, "data");
}

export async function listen({ dataDir, host, port, handleWeb } = {}) {
  if (typeof dataDir !== "string" || dataDir.length === 0) {
    throw new Error("dataDir is required");
  }
  const resolved = path.resolve(dataDir);
  const boundHost = host === undefined ? "127.0.0.1" : host;
  const boundPort = port === undefined ? 4873 : port;
  if (!Number.isInteger(boundPort) || boundPort < 0 || boundPort > 65535) {
    throw new Error("invalid port");
  }
  const db = openDatabase(resolved);
  let web = handleWeb;
  if (web === undefined) {
    try {
      const mod = await import("./web.js");
      web = mod.handleWeb;
    } catch (err) {
      db.close();
      throw err;
    }
  }
  const apiCtx = { db, dataDir: resolved, url: "" };
  const webCtx = { db, dataDir: resolved, searchPackages, readPackagePage, publishGzip };
  const server = createServer((req, res) => {
    void onRequest(req, res);
  });
  let actualPort;
  try {
    actualPort = await new Promise((resolve, reject) => {
      const onError = (err) => reject(err);
      server.once("error", onError);
      server.listen(boundPort, boundHost, () => {
        server.removeListener("error", onError);
        resolve(server.address().port);
      });
    });
  } catch (err) {
    db.close();
    throw err;
  }
  const url = `http://${boundHost}:${actualPort}`;
  apiCtx.url = url;

  async function onRequest(req, res) {
    try {
      try {
        assertRawUrl(req);
      } catch (err) {
        if (err instanceof RegistryError) {
          sendJson(res, err.status, { error: err.message });
          return;
        }
        throw err;
      }
      if (await handleApi(req, res, apiCtx)) return;
      const handled = await web(req, res, webCtx);
      if (!handled) sendJson(res, 404, { error: "not found" });
    } catch (err) {
      if (res.writableEnded) return;
      if (err instanceof RegistryError) {
        sendJson(res, err.status, { error: err.message });
        return;
      }
      process.stderr.write(`registry: ${err.code || err.name || "Error"}\n`);
      sendJson(res, 500, { error: "internal error" });
    }
  }

  return {
    url,
    host: boundHost,
    port: actualPort,
    close: async () => {
      server.closeAllConnections();
      await new Promise((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
      db.close();
    },
  };
}
