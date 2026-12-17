import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { childEnv } from "./child-env.js";
import { RuntimeExit } from "./exit.js";

const MAX_STDOUT_BYTES = 8 * 1024 * 1024;

export function classifyTool(tool) {
  if (!tool || typeof tool !== "object") return "unknown";
  if (tool.type === "skill") return "skill";
  if (tool.type === "mcp") return "mcp";
  if (tool.package && tool.description && tool.type === undefined) return "package";
  if (tool.description && typeof tool.usage === "string" && /^\.\//.test(tool.usage) && tool.type === undefined) {
    return "local";
  }
  return "unknown";
}

function assertInside(manifestDir, target) {
  const root = path.resolve(manifestDir);
  const resolved = path.resolve(target);
  const prefix = root.endsWith(path.sep) ? root : root + path.sep;
  if (resolved !== root && !resolved.startsWith(prefix)) {
    throw new RuntimeExit(2, "tool path escapes manifest directory");
  }
}

function assertRealInside(manifestDir, target) {
  let realRoot;
  let realTarget;
  try {
    realRoot = fs.realpathSync(manifestDir);
    realTarget = fs.realpathSync(target);
  } catch (err) {
    if (err && err.code === "ENOENT") return false;
    throw new RuntimeExit(2, "tool path escapes manifest directory");
  }
  const relative = path.relative(realRoot, realTarget);
  if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new RuntimeExit(2, "tool path escapes manifest directory");
  }
  return true;
}

function spawnRun(runPath, args) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const child = spawn(runPath, [], {
      cwd: path.dirname(runPath),
      env: childEnv(),
      stdio: ["pipe", "pipe", "inherit"]
    });
    let stdout = "";
    let received = 0;
    let tooLarge = false;
    const stopForSize = () => {
      if (tooLarge) return;
      tooLarge = true;
      stdout = "";
      try { child.kill("SIGKILL"); } catch { /* already exited */ }
    };
    child.on("error", (err) => {
      if (err.code === "ENOENT") {
        finish({ value: { error: "tool executable not found", path: runPath }, isError: true });
      } else {
        finish({ value: { error: "tool failed", status: 1 }, isError: true });
      }
    });
    child.stdout.setEncoding("utf8");
    child.stdout.on("error", () => {});
    child.stdout.on("data", (chunk) => {
      if (tooLarge) return;
      const bytes = Buffer.byteLength(chunk);
      if (received + bytes > MAX_STDOUT_BYTES) {
        stopForSize();
        return;
      }
      received += bytes;
      stdout += chunk;
    });
    child.on("close", (status) => {
      if (tooLarge) {
        finish({ value: { error: "tool output too large" }, isError: true });
        return;
      }
      if (status !== 0) {
        finish({
          value: { error: "tool failed", status: typeof status === "number" ? status : 1 },
          isError: true
        });
        return;
      }
      try {
        finish({ value: JSON.parse(stdout), isError: false });
      } catch {
        finish({ value: { error: "tool returned non-json" }, isError: true });
      }
    });
    child.stdin.on("error", (err) => {
      if (err && (err.code === "EPIPE" || err.code === "ERR_STREAM_DESTROYED")) return;
    });
    try {
      child.stdin.write(`${JSON.stringify(args)}\n`);
      child.stdin.end();
    } catch (err) {
      if (err && (err.code === "EPIPE" || err.code === "ERR_STREAM_DESTROYED")) return;
      finish({ value: { error: "tool failed", status: 1 }, isError: true });
    }
  });
}

async function runLocal(manifestDir, usage, args) {
  const usagePath = path.resolve(manifestDir, usage);
  const runPath = path.join(path.dirname(usagePath), "run");
  assertInside(manifestDir, usagePath);
  assertInside(manifestDir, runPath);
  if (!fs.existsSync(runPath)) {
    return { value: { error: "tool executable not found", path: runPath }, isError: true };
  }
  if (fs.existsSync(usagePath) && !assertRealInside(manifestDir, usagePath)) {
    return { value: { error: "tool executable not found", path: runPath }, isError: true };
  }
  if (!assertRealInside(manifestDir, runPath)) {
    return { value: { error: "tool executable not found", path: runPath }, isError: true };
  }
  return spawnRun(runPath, args);
}

export async function executeCall(manifest, manifestDir, name, args) {
  const tools = manifest.tools && typeof manifest.tools === "object" && !Array.isArray(manifest.tools)
    ? manifest.tools
    : {};
  if (!Object.prototype.hasOwnProperty.call(tools, name)) {
    return { value: { error: "unknown tool", name }, isError: true };
  }
  const kind = classifyTool(tools[name]);
  if (kind === "skill" || kind === "package" || kind === "mcp") {
    return { value: { error: "unsupported tool kind", kind }, isError: true };
  }
  if (kind !== "local") {
    return { value: { error: "unsupported tool kind", kind: "unknown" }, isError: true };
  }
  return runLocal(manifestDir, tools[name].usage, args);
}
