import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import Ajv from "ajv/dist/2020.js";

const VALIDATE_FLAGS = new Set(["manifest", "schema", "repo"]);
const BUILD_FLAGS = new Set([
  "manifest",
  "schema",
  "repo",
  "runtime",
  "hooks",
  "out",
  "tag",
  "engine",
]);

export function parseArgs(argv) {
  const args = argv.slice(2);
  const command = args[0];
  if (command !== "validate" && command !== "build") {
    return { ok: false, code: 2, message: "missing subcommand" };
  }
  const flags = {};
  const allowed = command === "validate" ? VALIDATE_FLAGS : BUILD_FLAGS;
  for (let i = 1; i < args.length; i += 1) {
    const token = args[i];
    if (!token.startsWith("--") || token === "--") {
      return { ok: false, code: 2, message: "positional arguments are not accepted" };
    }
    const key = token.slice(2);
    if (!allowed.has(key)) {
      return { ok: false, code: 2, message: `unknown flag --${key}` };
    }
    const value = args[i + 1];
    if (value === undefined || value.startsWith("--")) {
      return { ok: false, code: 2, message: `missing value for --${key}` };
    }
    flags[key] = value;
    i += 1;
  }
  if (!flags.manifest) return { ok: false, code: 2, message: "--manifest is required" };
  if (flags.engine !== undefined && !["auto", "docker", "podman", "dir"].includes(flags.engine)) {
    return { ok: false, code: 2, message: "invalid --engine" };
  }
  return { ok: true, command, flags };
}

export function findRepo(startDir) {
  let dir = path.resolve(startDir);
  const root = path.parse(dir).root;
  for (;;) {
    if (fs.existsSync(path.join(dir, "spec", "schema", "manifest.schema.json"))) return dir;
    if (dir === root) return null;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

export function imageTag(name, version) {
  return `${name}:${version.replaceAll("+", "-")}`;
}

export function readJsonFile(file) {
  let bytes;
  try {
    bytes = fs.readFileSync(file);
  } catch {
    return { ok: false, code: 2, message: `unreadable path: ${file}` };
  }
  try {
    return { ok: true, bytes, value: JSON.parse(bytes.toString("utf8")) };
  } catch {
    return { ok: false, code: 2, message: `invalid JSON: ${file}` };
  }
}

export function validateManifest(manifest, schema) {
  const ajv = new Ajv({ strict: false, allErrors: true });
  const validate = ajv.compile(schema);
  const errors = [];
  if (!validate(manifest)) {
    for (const err of validate.errors ?? []) {
      errors.push({ instancePath: err.instancePath, message: err.message });
    }
  }
  if (manifest && typeof manifest === "object") {
    for (const key of ["input", "output"]) {
      const candidate = manifest[key];
      if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) continue;
      const metaOk = ajv.validateSchema(candidate);
      if (!metaOk) {
        for (const err of ajv.errors ?? []) {
          errors.push({
            instancePath: `/${key}${err.instancePath ?? ""}`,
            message: err.message,
          });
        }
      }
    }
  }
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true };
}

function isGitStandIn(runtime) {
  const source = runtime && runtime.source;
  if (!source || typeof source !== "object") return false;
  if (source.ecosystem !== undefined) return false;
  if (source.forge !== "github" || source.repo !== "manifold/runtime") return false;
  if (source.host !== undefined && source.host !== "github.com") return false;
  if (runtime.command !== "manifold" || !Array.isArray(runtime.args)) return false;
  return runtime.args.length === 2
    && runtime.args[0] === "--manifest"
    && runtime.args[1] === "manifest.json";
}

function localToolRejection(id, tool) {
  if (!tool || typeof tool !== "object") return `tool is not a local usage file: ${id}`;
  if (tool.type === "skill" || (tool.source && tool.skill)) {
    return `skill tools are not built in v1: ${id}`;
  }
  if (tool.type === "mcp" || tool.protocol) return `mcp tools are not built in v1: ${id}`;
  if (tool.package || tool.source || tool.type) return `package tools are not built in v1: ${id}`;
  if (typeof tool.usage === "string" && /^\.\/.+/.test(tool.usage)) return null;
  return `tool is not a local usage file: ${id}`;
}

export function assertBuildable(manifest) {
  if (typeof manifest.prompt === "string" && manifest.prompt.startsWith("../")) {
    return { ok: false, code: 4, message: "prompt path must not start with ../" };
  }
  if (manifest.runtime !== undefined && !isGitStandIn(manifest.runtime)) {
    return { ok: false, code: 4, message: "runtime must be omitted or the manifold/runtime git pin" };
  }
  const providerTools = manifest.model && manifest.model.providerTools;
  if (Array.isArray(providerTools) && providerTools.length > 0) {
    return { ok: false, code: 4, message: "provider tools are not built in v1" };
  }
  if (manifest.agents && typeof manifest.agents === "object" && Object.keys(manifest.agents).length > 0) {
    return { ok: false, code: 4, message: "agents are not built in v1" };
  }
  if (Array.isArray(manifest.config) && manifest.config.length > 0) {
    return { ok: false, code: 4, message: "config is not built in v1" };
  }
  for (const hook of manifest.hooks ?? []) {
    const pkg = hook.package ?? {};
    if (pkg.ecosystem !== "npm" || pkg.name !== "@manifold/hooks" || pkg.version !== "1.0.0") {
      return { ok: false, code: 4, message: "hook package must be npm @manifold/hooks@1.0.0" };
    }
  }
  for (const [id, tool] of Object.entries(manifest.tools ?? {})) {
    const message = localToolRejection(id, tool);
    if (message) return { ok: false, code: 4, message };
  }
  return { ok: true };
}

function nonEmpty(value) {
  return Boolean(value)
    && typeof value === "object"
    && !Array.isArray(value)
    && Object.keys(value).length > 0;
}

function inside(root, target) {
  const rel = path.relative(root, target);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

function copyTree(src, dest, skipDirNames) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.cpSync(src, dest, {
    recursive: true,
    filter(source) {
      const rel = path.relative(src, source);
      if (!rel) return true;
      return !rel.split(path.sep).some((part) => skipDirNames.includes(part));
    },
  });
}

function resolveInside(root, requestPath, label) {
  const abs = path.resolve(root, requestPath);
  if (!inside(root, abs)) {
    return { ok: false, code: 2, message: `${label} path escapes the manifest directory: ${requestPath}` };
  }
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
    return { ok: false, code: 3, message: `${label} file not found: ${requestPath}` };
  }
  let real;
  let realRoot;
  try {
    real = fs.realpathSync(abs);
    realRoot = fs.realpathSync(root);
  } catch {
    return { ok: false, code: 2, message: `unreadable path: ${requestPath}` };
  }
  if (!inside(realRoot, real)) {
    return { ok: false, code: 2, message: `${label} path escapes the manifest directory: ${requestPath}` };
  }
  return { ok: true, abs, real };
}

export function localDigest(dir, skipDirNames = [".git", "node_modules"]) {
  const root = path.resolve(dir);
  const files = [];
  function walk(current) {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (skipDirNames.includes(entry.name)) continue;
        walk(full);
        continue;
      }
      if (!entry.isFile()) continue;
      files.push(path.relative(root, full).split(path.sep).join("/"));
    }
  }
  walk(root);
  files.sort((a, b) => Buffer.compare(Buffer.from(a, "utf8"), Buffer.from(b, "utf8")));
  const hash = crypto.createHash("sha256");
  for (const rel of files) {
    hash.update(rel, "utf8");
    hash.update(Buffer.from([0]));
    hash.update(fs.readFileSync(path.join(root, ...rel.split("/"))));
    hash.update(Buffer.from([0]));
  }
  return `sha256-${hash.digest("base64")}`;
}

export function resolveRuntime(manifest, runtimeDir) {
  const dir = path.resolve(runtimeDir);
  let kind = "default";
  if (manifest.runtime !== undefined) {
    if (!isGitStandIn(manifest.runtime)) {
      return { ok: false, code: 4, message: "runtime must be omitted or the manifold/runtime git pin" };
    }
    kind = "local-git";
  }
  const bin = path.join(dir, "bin", "manifold");
  if (!fs.existsSync(bin) || !fs.statSync(bin).isFile()) {
    return { ok: false, code: 3, message: "runtime/bin/manifold not found" };
  }
  const pkgPath = path.join(dir, "package.json");
  if (fs.existsSync(pkgPath)) {
    let pkg;
    try {
      pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    } catch {
      return { ok: false, code: 2, message: "runtime/package.json is not valid JSON" };
    }
    if ((nonEmpty(pkg.dependencies) || nonEmpty(pkg.optionalDependencies))
      && !fs.existsSync(path.join(dir, "node_modules"))) {
      return { ok: false, code: 3, message: "runtime/node_modules not found" };
    }
  }
  return {
    ok: true,
    kind,
    dir,
    command: "manifold",
    args: ["--manifest", "manifest.json"],
  };
}

export function resolveHooks(manifest, hooksDir) {
  const hooks = Array.isArray(manifest.hooks) ? manifest.hooks : [];
  if (hooks.length === 0) return { ok: true, copy: false };
  for (const hook of hooks) {
    const pkg = hook.package ?? {};
    if (pkg.ecosystem !== "npm" || pkg.name !== "@manifold/hooks" || pkg.version !== "1.0.0") {
      return { ok: false, code: 4, message: "hook package must be npm @manifold/hooks@1.0.0" };
    }
  }
  const pkgPath = path.join(hooksDir, "package.json");
  if (!fs.existsSync(pkgPath)) {
    return { ok: false, code: 3, message: "hooks/package.json not found" };
  }
  let pkg;
  try {
    pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
  } catch {
    return { ok: false, code: 3, message: "hooks/package.json not found" };
  }
  if (pkg.name !== "@manifold/hooks" || pkg.version !== "1.0.0") {
    return { ok: false, code: 3, message: "hooks package must be @manifold/hooks@1.0.0" };
  }
  if (nonEmpty(pkg.dependencies) || nonEmpty(pkg.optionalDependencies)) {
    return { ok: false, code: 4, message: "hooks dependencies are not installed by the bootloader" };
  }
  return { ok: true, copy: true };
}

function planTools(manifest, manifestDir) {
  const tools = [];
  for (const [id, tool] of Object.entries(manifest.tools ?? {})) {
    const resolved = resolveInside(manifestDir, tool.usage, "usage");
    if (!resolved.ok) return resolved;
    const srcDir = path.dirname(resolved.abs);
    const relDir = path.relative(manifestDir, srcDir);
    if (!inside(manifestDir, srcDir) || relDir === "" || relDir.startsWith("..")) {
      return { ok: false, code: 2, message: `usage path escapes the manifest directory: ${tool.usage}` };
    }
    const realParent = fs.realpathSync(srcDir);
    if (!inside(fs.realpathSync(manifestDir), realParent)) {
      return { ok: false, code: 2, message: `usage path escapes the manifest directory: ${tool.usage}` };
    }
    tools.push({ id, usage: tool.usage, srcDir, relDir });
  }
  return { ok: true, tools };
}

function planPrompt(manifest, manifestDir) {
  if (typeof manifest.prompt !== "string" || !manifest.prompt.startsWith("./")) {
    return { ok: true, copy: false };
  }
  const resolved = resolveInside(manifestDir, manifest.prompt, "prompt");
  if (!resolved.ok) return resolved;
  return {
    ok: true,
    copy: true,
    src: resolved.abs,
    rel: path.relative(manifestDir, resolved.abs),
  };
}

export function stage(options) {
  const manifestPath = path.resolve(options.manifestPath);
  const schemaPath = path.resolve(options.schemaPath);
  const outDir = path.resolve(options.outDir);
  const { repo, tag, engine } = options;
  const runtimeDir = path.resolve(options.runtimeDir);
  const hooksDir = path.resolve(options.hooksDir);
  if (!repo || !fs.existsSync(path.join(repo, "spec", "schema", "manifest.schema.json"))) {
    return { ok: false, code: 2, message: "repo root not found" };
  }
  if (!fs.existsSync(schemaPath)) {
    return { ok: false, code: 2, message: `unreadable path: ${schemaPath}` };
  }
  if (typeof tag !== "string" || tag.length === 0) {
    return { ok: false, code: 2, message: "invalid --tag" };
  }
  if (!["dir", "docker", "podman"].includes(engine)) {
    return { ok: false, code: 2, message: "invalid --engine" };
  }
  const manifestFile = readJsonFile(manifestPath);
  if (!manifestFile.ok) return manifestFile;
  const manifest = manifestFile.value;
  const decision = assertBuildable(manifest);
  if (!decision.ok) return decision;
  const runtime = resolveRuntime(manifest, runtimeDir);
  if (!runtime.ok) return runtime;
  const hooks = resolveHooks(manifest, hooksDir);
  if (!hooks.ok) return hooks;
  const manifestDir = path.dirname(manifestPath);
  const toolPlan = planTools(manifest, manifestDir);
  if (!toolPlan.ok) return toolPlan;
  const promptPlan = planPrompt(manifest, manifestDir);
  if (!promptPlan.ok) return promptPlan;

  let packages = [];
  if (hooks.copy) {
    const digest = localDigest(hooksDir);
    for (const hook of manifest.hooks) {
      if (hook.package.integrity !== undefined && hook.package.integrity !== digest) {
        return { ok: false, code: 1, message: `integrity does not match: ${hook.id}` };
      }
    }
    const recorded = manifest.hooks.find((hook) => hook.package.integrity)?.package.integrity ?? digest;
    packages = [{
      ecosystem: "npm",
      name: "@manifold/hooks",
      version: "1.0.0",
      resolved: "file:hooks",
      integrity: recorded,
    }];
  }

  const fixturesSrc = path.join(manifestDir, "fixtures");
  const hasFixtures = fs.existsSync(fixturesSrc) && fs.statSync(fixturesSrc).isDirectory();

  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, "manifest.json"), manifestFile.bytes);

  for (const tool of toolPlan.tools) {
    const destDir = path.join(outDir, tool.relDir);
    copyTree(tool.srcDir, destDir, []);
    const runFile = path.join(destDir, "run");
    if (fs.existsSync(runFile) && fs.statSync(runFile).isFile()) fs.chmodSync(runFile, 0o755);
  }
  if (promptPlan.copy) {
    const dest = path.join(outDir, promptPlan.rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(promptPlan.src, dest);
  }
  if (hasFixtures) {
    copyTree(fixturesSrc, path.join(outDir, "fixtures"), []);
    const fakeDest = path.join(outDir, "fixtures", "fake-model");
    if (fs.existsSync(fakeDest)) fs.chmodSync(fakeDest, 0o755);
  }
  copyTree(runtime.dir, path.join(outDir, "runtime"), [".git"]);
  fs.chmodSync(path.join(outDir, "runtime", "bin", "manifold"), 0o755);
  if (hooks.copy) {
    copyTree(
      hooksDir,
      path.join(outDir, "node_modules", "@manifold", "hooks"),
      [".git", "node_modules"],
    );
  }

  const hasFakeModel = fs.existsSync(path.join(outDir, "fixtures", "fake-model"));
  const hasTools = toolPlan.tools.length > 0;
  const hasNodeModules = hooks.copy;
  const bootloaderPkg = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  const buildInfo = {
    bootloader: bootloaderPkg.version,
    name: manifest.name,
    version: manifest.version,
    runtime: {
      kind: runtime.kind,
      path: runtime.dir,
      command: runtime.command,
      args: runtime.args,
    },
    packages,
    tools: toolPlan.tools.map((tool) => ({ id: tool.id, usage: tool.usage })),
    engine,
  };
  fs.writeFileSync(path.join(outDir, "build-info.json"), `${JSON.stringify(buildInfo, null, 2)}\n`);
  const env = {};
  if (hasFakeModel) env.MANIFOLD_MODEL_CMD = path.join(outDir, "fixtures", "fake-model");
  fs.mkdirSync(path.join(outDir, "bin"), { recursive: true });
  fs.writeFileSync(path.join(outDir, "bin", "manifold"), wrapperScript());
  fs.chmodSync(path.join(outDir, "bin", "manifold"), 0o755);
  fs.writeFileSync(
    path.join(outDir, "Dockerfile"),
    dockerfile({ hasNodeModules, hasTools, hasFixtures, hasFakeModel }),
  );
  return { ok: true, buildInfo, env, hasTools, hasFixtures, hasFakeModel, hasNodeModules };
}

export function wrapperScript() {
  return [
    "#!/bin/sh",
    "set -eu",
    'ROOT=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)',
    'cd "$ROOT"',
    'if [ -d "$ROOT/node_modules" ]; then',
    '  NODE_PATH="$ROOT/node_modules${NODE_PATH:+:$NODE_PATH}"',
    "  export NODE_PATH",
    "fi",
    'if [ -z "${MANIFOLD_MODEL_CMD:-}" ] && [ -f "$ROOT/fixtures/fake-model" ]; then',
    '  MANIFOLD_MODEL_CMD="$ROOT/fixtures/fake-model"',
    "  export MANIFOLD_MODEL_CMD",
    "fi",
    'exec "$ROOT/runtime/bin/manifold" "$@"',
    "",
  ].join("\n");
}

export function dockerfile({ hasNodeModules, hasTools, hasFixtures, hasFakeModel }) {
  const lines = [
    "FROM node:22-bookworm-slim",
    "WORKDIR /app",
    "COPY manifest.json build-info.json /app/",
    "COPY bin /app/bin",
    "COPY runtime /app/runtime",
  ];
  if (hasNodeModules) lines.push("COPY node_modules /app/node_modules");
  if (hasTools) lines.push("COPY tools /app/tools");
  if (hasFixtures) lines.push("COPY fixtures /app/fixtures");
  lines.push("ENV NODE_PATH=/app/node_modules");
  if (hasFakeModel) lines.push("ENV MANIFOLD_MODEL_CMD=/app/fixtures/fake-model");
  lines.push('ENTRYPOINT ["/app/bin/manifold"]');
  lines.push('CMD ["--manifest", "manifest.json"]');
  return `${lines.join("\n")}\n`;
}

function engineReady(name, env) {
  const result = spawnSync(name, ["info"], { env, stdio: "ignore" });
  return result.status === 0;
}

export function selectEngine(requested, env = process.env) {
  if (requested === "dir") return { ok: true, engine: "dir" };
  if (requested === "docker" || requested === "podman") {
    if (!engineReady(requested, env)) {
      return { ok: false, code: 5, message: `${requested} info failed` };
    }
    return { ok: true, engine: requested };
  }
  if (engineReady("docker", env)) return { ok: true, engine: "docker" };
  if (engineReady("podman", env)) return { ok: true, engine: "podman" };
  return { ok: true, engine: "dir" };
}

export function buildImage({ engine, outDir, tag, env = process.env }) {
  const result = spawnSync(engine, ["build", "-t", tag, "-f", "Dockerfile", "."], {
    cwd: outDir,
    env,
    encoding: "utf8",
  });
  if (result.status !== 0) {
    const detail = `${result.stderr || result.error?.message || "build failed"}`.trim();
    return { ok: false, code: 5, message: `${engine} build failed: ${detail}` };
  }
  return { ok: true, engine, image: tag };
}
