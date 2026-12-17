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

const KEBAB_NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

function inside(root, target) {
  const rel = path.relative(root, target);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

function isFilesystemRoot(dir) {
  return path.resolve(dir) === path.parse(path.resolve(dir)).root;
}

function assertKebabName(name) {
  if (typeof name !== "string" || !KEBAB_NAME.test(name)) {
    return { ok: false, code: 2, message: "manifest name must be kebab-case" };
  }
  return null;
}

function assertSafeOutDir(outDir, repo) {
  const resolved = path.resolve(outDir);
  const repoResolved = path.resolve(repo);
  if (isFilesystemRoot(resolved) || resolved === repoResolved) {
    return { ok: false, code: 2, message: "refusing to delete output directory" };
  }
  let realOut = null;
  try {
    if (fs.existsSync(resolved)) realOut = fs.realpathSync(resolved);
  } catch {
    return { ok: false, code: 2, message: "refusing to delete output directory" };
  }
  if (realOut === null) return null;
  let realRepo;
  try {
    realRepo = fs.realpathSync(repoResolved);
  } catch {
    return { ok: false, code: 2, message: "repo root not found" };
  }
  if (isFilesystemRoot(realOut) || realOut === realRepo) {
    return { ok: false, code: 2, message: "refusing to delete output directory" };
  }
  return null;
}

function symlinkPathError(root, target, label) {
  const rel = path.relative(root, target);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    return { ok: false, code: 2, message: `symlink in ${label}: ${rel}` };
  }
  let current = root;
  for (const part of rel.split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    let st;
    try {
      st = fs.lstatSync(current);
    } catch {
      return { ok: false, code: 2, message: `unreadable path: ${rel}` };
    }
    if (st.isSymbolicLink()) {
      const shown = path.relative(root, current).split(path.sep).join("/");
      return { ok: false, code: 2, message: `symlink in ${label}: ${shown}` };
    }
  }
  return null;
}

function findSymlink(root, skipDirNames = []) {
  let st;
  try {
    st = fs.lstatSync(root);
  } catch {
    return { error: { ok: false, code: 2, message: `unreadable path: ${root}` } };
  }
  if (st.isSymbolicLink()) return { link: root };
  if (!st.isDirectory()) return { link: null };
  const pending = [root];
  while (pending.length > 0) {
    const current = pending.pop();
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      return { error: { ok: false, code: 2, message: `unreadable path: ${current}` } };
    }
    for (const entry of entries) {
      if (skipDirNames.includes(entry.name)) continue;
      const full = path.join(current, entry.name);
      if (entry.isSymbolicLink()) return { link: full };
      if (entry.isDirectory()) pending.push(full);
    }
  }
  return { link: null };
}

function symlinkTreeError(root, label, skipDirNames = []) {
  const found = findSymlink(root, skipDirNames);
  if (found.error) return found.error;
  if (!found.link) return null;
  const rel = path.relative(root, found.link);
  const shown = rel ? rel.split(path.sep).join("/") : path.basename(root);
  return { ok: false, code: 2, message: `symlink in ${label}: ${shown}` };
}

function runtimeBinSymlinkError(runtimeDir, outDir) {
  const bin = path.join(runtimeDir, "bin", "manifold");
  let st;
  try {
    st = fs.lstatSync(bin);
  } catch {
    return null;
  }
  if (!st.isSymbolicLink()) return null;
  const stagedRoot = path.resolve(outDir, "runtime");
  const stagedBin = path.join(stagedRoot, "bin", "manifold");
  let link;
  try {
    link = fs.readlinkSync(bin);
  } catch {
    return { ok: false, code: 2, message: "symlink in runtime/bin/manifold escapes the runtime directory" };
  }
  if (!inside(stagedRoot, path.resolve(path.dirname(stagedBin), link))) {
    return { ok: false, code: 2, message: "symlink in runtime/bin/manifold escapes the runtime directory" };
  }
  let real;
  let root;
  try {
    real = fs.realpathSync(bin);
    root = fs.realpathSync(runtimeDir);
  } catch {
    return { ok: false, code: 2, message: "symlink in runtime/bin/manifold escapes the runtime directory" };
  }
  if (!inside(root, real)) {
    return { ok: false, code: 2, message: "symlink in runtime/bin/manifold escapes the runtime directory" };
  }
  return null;
}

function chmodRegularIfPresent(file) {
  let st;
  try {
    st = fs.lstatSync(file);
  } catch (err) {
    if (err.code === "ENOENT") return { ok: true };
    return { ok: false, code: 2, message: `unreadable path: ${file}` };
  }
  if (st.isSymbolicLink()) {
    return { ok: false, code: 2, message: `refusing to chmod symlink: ${file}` };
  }
  if (st.isFile()) fs.chmodSync(file, 0o755);
  return { ok: true };
}

function chmodRuntimeBin(runtimeDest) {
  const bin = path.join(runtimeDest, "bin", "manifold");
  let st;
  try {
    st = fs.lstatSync(bin);
  } catch {
    return { ok: false, code: 3, message: "runtime/bin/manifold not found" };
  }
  if (st.isSymbolicLink()) {
    let real;
    let root;
    try {
      real = fs.realpathSync(bin);
      root = fs.realpathSync(runtimeDest);
    } catch {
      return { ok: false, code: 2, message: "symlink in runtime/bin/manifold escapes the runtime directory" };
    }
    if (!inside(root, real)) {
      return { ok: false, code: 2, message: "symlink in runtime/bin/manifold escapes the runtime directory" };
    }
    const target = fs.lstatSync(real);
    if (!target.isFile()) {
      return { ok: false, code: 2, message: "symlink in runtime/bin/manifold escapes the runtime directory" };
    }
    fs.chmodSync(real, 0o755);
    return { ok: true };
  }
  if (!st.isFile()) {
    return { ok: false, code: 2, message: "runtime/bin/manifold not found" };
  }
  fs.chmodSync(bin, 0o755);
  return { ok: true };
}

function stagedCopyPaths(tools, promptPlan) {
  const paths = [];
  const seen = new Set();
  for (const tool of tools) {
    const top = tool.relDir.split(path.sep).filter(Boolean)[0];
    if (!top || seen.has(top)) continue;
    seen.add(top);
    paths.push(top.split(path.sep).join("/"));
  }
  if (promptPlan.copy) {
    const rel = promptPlan.rel.split(path.sep).join("/");
    if (rel && !seen.has(rel)) {
      seen.add(rel);
      paths.push(rel);
    }
  }
  return paths;
}

function copyTree(src, dest, skipDirNames, verbatimSymlinks = false) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.cpSync(src, dest, {
    recursive: true,
    verbatimSymlinks,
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
  const rel = path.relative(root, abs);
  let current = root;
  for (const part of rel.split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    let st;
    try {
      st = fs.lstatSync(current);
    } catch (err) {
      if (err.code === "ENOENT") {
        return { ok: false, code: 3, message: `${label} file not found: ${requestPath}` };
      }
      return { ok: false, code: 2, message: `unreadable path: ${requestPath}` };
    }
    if (st.isSymbolicLink()) {
      return { ok: false, code: 2, message: `symlink in ${label}: ${requestPath}` };
    }
  }
  let finalStat;
  try {
    finalStat = fs.lstatSync(abs);
  } catch (err) {
    if (err.code === "ENOENT") {
      return { ok: false, code: 3, message: `${label} file not found: ${requestPath}` };
    }
    return { ok: false, code: 2, message: `unreadable path: ${requestPath}` };
  }
  if (!finalStat.isFile()) {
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

  const nameError = assertKebabName(manifest.name);
  if (nameError) return nameError;
  const outError = assertSafeOutDir(outDir, repo);
  if (outError) return outError;

  for (const tool of toolPlan.tools) {
    const pathError = symlinkPathError(manifestDir, tool.srcDir, "tool directory");
    if (pathError) return pathError;
    const treeError = symlinkTreeError(tool.srcDir, "tool directory");
    if (treeError) return treeError;
  }
  if (promptPlan.copy) {
    const pathError = symlinkPathError(manifestDir, promptPlan.src, "prompt file");
    if (pathError) return pathError;
  }

  const fixturesSrc = path.join(manifestDir, "fixtures");
  let fixturesStat = null;
  try {
    fixturesStat = fs.lstatSync(fixturesSrc);
  } catch (err) {
    if (err.code !== "ENOENT") {
      return { ok: false, code: 2, message: "unreadable path: fixtures" };
    }
  }
  if (fixturesStat?.isSymbolicLink()) {
    return { ok: false, code: 2, message: "symlink in fixtures: fixtures" };
  }
  const hasFixtures = Boolean(fixturesStat?.isDirectory());
  if (hasFixtures) {
    const treeError = symlinkTreeError(fixturesSrc, "fixtures");
    if (treeError) return treeError;
  }

  const runtimeLink = runtimeBinSymlinkError(runtime.dir, outDir);
  if (runtimeLink) return runtimeLink;

  let packages = [];
  if (hooks.copy) {
    const treeError = symlinkTreeError(hooksDir, "hooks", [".git", "node_modules"]);
    if (treeError) return treeError;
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

  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, "manifest.json"), manifestFile.bytes);

  for (const tool of toolPlan.tools) {
    const destDir = path.join(outDir, tool.relDir);
    copyTree(tool.srcDir, destDir, []);
    const chmodRun = chmodRegularIfPresent(path.join(destDir, "run"));
    if (!chmodRun.ok) return chmodRun;
  }
  if (promptPlan.copy) {
    const dest = path.join(outDir, promptPlan.rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const promptStat = fs.lstatSync(promptPlan.src);
    if (promptStat.isSymbolicLink()) {
      return { ok: false, code: 2, message: `symlink in prompt file: ${promptPlan.rel}` };
    }
    fs.copyFileSync(promptPlan.src, dest);
  }
  if (hasFixtures) {
    copyTree(fixturesSrc, path.join(outDir, "fixtures"), []);
    const chmodFake = chmodRegularIfPresent(path.join(outDir, "fixtures", "fake-model"));
    if (!chmodFake.ok) return chmodFake;
  }
  copyTree(runtime.dir, path.join(outDir, "runtime"), [".git"], true);
  const chmodBin = chmodRuntimeBin(path.join(outDir, "runtime"));
  if (!chmodBin.ok) return chmodBin;
  if (hooks.copy) {
    copyTree(
      hooksDir,
      path.join(outDir, "node_modules", "@manifold", "hooks"),
      [".git", "node_modules"],
    );
  }

  let hasFakeModel = false;
  try {
    hasFakeModel = fs.lstatSync(path.join(outDir, "fixtures", "fake-model")).isFile();
  } catch {
    hasFakeModel = false;
  }
  const hasTools = toolPlan.tools.length > 0;
  const hasNodeModules = hooks.copy;
  const copyPaths = stagedCopyPaths(toolPlan.tools, promptPlan);
  for (const rel of copyPaths) {
    if (!/^[A-Za-z0-9._@-]+(?:\/[A-Za-z0-9._@-]+)*$/.test(rel)) {
      return { ok: false, code: 2, message: `staged path is not safe to copy: ${rel}` };
    }
  }
  const bootloaderPkg = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  const buildInfo = {
    bootloader: bootloaderPkg.version,
    name: manifest.name,
    version: manifest.version,
    runtime: {
      kind: runtime.kind,
      path: "runtime",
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
  const wrapperPath = path.join(outDir, "bin", "manifold");
  let wrapperStat = null;
  try {
    wrapperStat = fs.lstatSync(wrapperPath);
  } catch (err) {
    if (err.code !== "ENOENT") {
      return { ok: false, code: 2, message: `unreadable path: ${wrapperPath}` };
    }
  }
  if (wrapperStat?.isSymbolicLink()) {
    return { ok: false, code: 2, message: "refusing to chmod symlink: bin/manifold" };
  }
  fs.writeFileSync(wrapperPath, wrapperScript());
  fs.chmodSync(wrapperPath, 0o755);
  fs.writeFileSync(
    path.join(outDir, "Dockerfile"),
    dockerfile({ hasNodeModules, hasFixtures, hasFakeModel, copyPaths }),
  );
  return { ok: true, buildInfo, env, hasTools, hasFixtures, hasFakeModel, hasNodeModules, copyPaths };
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

export function dockerfile({ hasNodeModules, hasFixtures, hasFakeModel, copyPaths = [] }) {
  const lines = [
    "FROM node:22-bookworm-slim",
    "WORKDIR /app",
    "COPY manifest.json build-info.json /app/",
    "COPY bin /app/bin",
    "COPY runtime /app/runtime",
  ];
  if (hasNodeModules) lines.push("COPY node_modules /app/node_modules");
  const reserved = new Set(["manifest.json", "build-info.json", "bin", "runtime", "Dockerfile"]);
  if (hasNodeModules) reserved.add("node_modules");
  if (hasFixtures) reserved.add("fixtures");
  for (const rel of copyPaths) {
    const normalized = String(rel).split(path.sep).join("/");
    if (!normalized || normalized === "." || normalized.startsWith("/") || normalized.startsWith("../")) continue;
    if (reserved.has(normalized)) continue;
    const line = `COPY ${normalized} /app/${normalized}`;
    if (!lines.includes(line)) lines.push(line);
  }
  if (hasFixtures) lines.push("COPY fixtures /app/fixtures");
  lines.push("ENV NODE_PATH=/app/node_modules");
  if (hasFakeModel) lines.push("ENV MANIFOLD_MODEL_CMD=/app/fixtures/fake-model");
  lines.push("USER node");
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
