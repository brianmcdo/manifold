import { createConnection, createServer } from "node:net";
import { realpathSync, unlinkSync, chmodSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Allows only `docker run --rm -i citation-researcher:1.0.0`.
// Host mounts, privileged mode, extra capabilities, and other images are rejected.
export const ALLOWED_IMAGE = "citation-researcher:1.0.0";

const DEFAULT_MASKED = [
  "/proc/acpi",
  "/proc/asound",
  "/proc/kcore",
  "/proc/keys",
  "/proc/latency_stats",
  "/proc/sched_debug",
  "/proc/scsi",
  "/proc/timer_list",
  "/proc/timer_stats",
  "/sys/devices/virtual/powercap",
  "/sys/firmware",
];

const DEFAULT_READONLY = [
  "/proc/bus",
  "/proc/fs",
  "/proc/irq",
  "/proc/sys",
  "/proc/sysrq-trigger",
];

const HEADER_LIMIT = 64 * 1024;
const BODY_LIMIT = 2 * 1024 * 1024;

function emptyList(value) {
  return value == null || (Array.isArray(value) && value.length === 0);
}

function emptyObject(value) {
  return (
    value == null ||
    (typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === 0)
  );
}

function plainNumber(value) {
  return value == null || typeof value === "number";
}

function covers(value, required) {
  if (value == null) {
    return true;
  }
  if (!Array.isArray(value)) {
    return false;
  }
  const have = new Set(value);
  return required.every((path) => have.has(path));
}

const HOST_CHECKS = {
  Annotations: emptyObject,
  AutoRemove: (value) => value == null || typeof value === "boolean",
  Binds: emptyList,
  BlkioDeviceReadBps: emptyList,
  BlkioDeviceReadIOps: emptyList,
  BlkioDeviceWriteBps: emptyList,
  BlkioDeviceWriteIOps: emptyList,
  BlkioWeight: plainNumber,
  BlkioWeightDevice: emptyList,
  CapAdd: emptyList,
  CapDrop: (value) => value == null || Array.isArray(value),
  Cgroup: (value) => value == null || value === "",
  CgroupParent: (value) => value == null || value === "",
  CgroupnsMode: (value) => value == null || value === "" || value === "private",
  ConsoleSize: (value) =>
    value == null || (Array.isArray(value) && value.length === 2 && value.every((n) => typeof n === "number")),
  ContainerIDFile: (value) => value == null || value === "",
  CpuCount: plainNumber,
  CpuPercent: plainNumber,
  CpuPeriod: plainNumber,
  CpuQuota: plainNumber,
  CpuRealtimePeriod: plainNumber,
  CpuRealtimeRuntime: plainNumber,
  CpuShares: plainNumber,
  CpusetCpus: (value) => value == null || value === "",
  CpusetMems: (value) => value == null || value === "",
  DeviceCgroupRules: emptyList,
  DeviceRequests: emptyList,
  Devices: emptyList,
  Dns: (value) => value == null || Array.isArray(value),
  DnsOptions: (value) => value == null || Array.isArray(value),
  DnsSearch: (value) => value == null || Array.isArray(value),
  ExtraHosts: (value) => value == null || Array.isArray(value),
  GroupAdd: (value) => value == null || Array.isArray(value),
  IOMaximumBandwidth: plainNumber,
  IOMaximumIOps: plainNumber,
  Init: (value) => value == null || typeof value === "boolean",
  IpcMode: (value) => value == null || value === "" || value === "private" || value === "none",
  Isolation: (value) => value == null || value === "" || value === "default",
  KernelMemory: plainNumber,
  KernelMemoryTCP: plainNumber,
  Links: emptyList,
  LogConfig: (value) => {
    if (value == null) {
      return true;
    }
    const type = value.Type || "";
    if (type !== "" && type !== "json-file" && type !== "local" && type !== "none") {
      return false;
    }
    const config = value.Config || {};
    return Object.keys(config).every((key) => key === "max-size" || key === "max-file");
  },
  MaskedPaths: (value) => covers(value, DEFAULT_MASKED),
  Memory: plainNumber,
  MemoryReservation: plainNumber,
  MemorySwap: plainNumber,
  MemorySwappiness: plainNumber,
  Mounts: emptyList,
  NanoCpus: plainNumber,
  NetworkMode: (value) =>
    value == null || value === "" || value === "default" || value === "bridge",
  OomKillDisable: (value) => value == null || typeof value === "boolean",
  OomScoreAdj: plainNumber,
  PidMode: (value) => value == null || value === "" || value === "private",
  PidsLimit: plainNumber,
  PortBindings: emptyObject,
  Privileged: (value) => value == null || value === false,
  PublishAllPorts: (value) => value == null || value === false,
  ReadonlyPaths: (value) => covers(value, DEFAULT_READONLY),
  ReadonlyRootfs: (value) => value == null || typeof value === "boolean",
  RestartPolicy: (value) => {
    if (value == null) {
      return true;
    }
    const name = value.Name || "";
    return (name === "" || name === "no") && (value.MaximumRetryCount == null || value.MaximumRetryCount === 0);
  },
  Runtime: (value) => value == null || value === "" || value === "runc",
  SecurityOpt: (value) => {
    if (emptyList(value)) {
      return true;
    }
    return (
      Array.isArray(value) &&
      value.every((item) => item === "no-new-privileges:true" || item === "no-new-privileges=true")
    );
  },
  ShmSize: (value) => value == null || (typeof value === "number" && value >= 0 && value <= 1024 * 1024 * 1024),
  StorageOpt: emptyObject,
  Sysctls: emptyObject,
  Tmpfs: emptyObject,
  UTSMode: (value) => value == null || value === "",
  Ulimits: (value) => value == null || Array.isArray(value),
  UsernsMode: (value) => value == null || value === "",
  VolumeDriver: (value) => value == null || value === "",
  VolumesFrom: emptyList,
};

function versionPrefix(path) {
  return path.replace(/^\/v\d+(?:\.\d+)?/, "");
}

function knownContainer(ids, id) {
  if (ids.has(id)) {
    return true;
  }
  if (!/^[a-f0-9]{12,64}$/.test(id)) {
    return false;
  }
  let matches = 0;
  for (const item of ids) {
    if (item.startsWith(id)) {
      matches += 1;
    }
  }
  return matches === 1;
}

function createProblem(rawBody) {
  let body;
  try {
    body = JSON.parse(rawBody.toString("utf8") || "{}");
  } catch {
    return "container create body is not JSON";
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return "container create body is not an object";
  }
  if (body.Image !== ALLOWED_IMAGE) {
    return `image must be ${ALLOWED_IMAGE}`;
  }
  if (body.Entrypoint != null) {
    return "entrypoint override is not allowed";
  }
  if (body.Cmd != null) {
    return "command override is not allowed";
  }
  if (body.User != null && body.User !== "") {
    return "user override is not allowed";
  }
  if (body.WorkingDir != null && body.WorkingDir !== "") {
    return "working directory override is not allowed";
  }
  if (!emptyObject(body.Volumes)) {
    return "volume declarations are not allowed";
  }
  const networking = body.NetworkingConfig;
  if (networking != null) {
    if (typeof networking !== "object" || Array.isArray(networking)) {
      return "networking config is not allowed";
    }
    const endpoints = networking.EndpointsConfig;
    if (!emptyObject(endpoints)) {
      const names = Object.keys(endpoints);
      if (names.length !== 1 || (names[0] !== "default" && names[0] !== "bridge")) {
        return "network endpoints are not allowed";
      }
      const endpoint = endpoints[names[0]];
      if (endpoint == null || typeof endpoint !== "object" || Array.isArray(endpoint)) {
        return "network endpoints are not allowed";
      }
      if (
        endpoint.IPAMConfig != null ||
        !emptyList(endpoint.Links) ||
        !emptyList(endpoint.Aliases) ||
        !emptyObject(endpoint.DriverOpts) ||
        endpoint.NetworkID ||
        endpoint.EndpointID ||
        endpoint.Gateway ||
        endpoint.IPAddress ||
        endpoint.MacAddress ||
        endpoint.IPv6Gateway ||
        endpoint.GlobalIPv6Address
      ) {
        return "network endpoints are not allowed";
      }
    }
  }
  const host = body.HostConfig == null ? {} : body.HostConfig;
  if (typeof host !== "object" || Array.isArray(host)) {
    return "host config is not an object";
  }
  for (const [key, value] of Object.entries(host)) {
    const check = HOST_CHECKS[key];
    if (!check) {
      return `host config field ${key} is not allowed`;
    }
    if (!check(value)) {
      return `host config field ${key} is not allowed`;
    }
  }
  return "";
}

export function assessRequest(method, target, rawBody, ids) {
  const path = target.split("?")[0];
  const route = versionPrefix(path);
  if ((method === "GET" || method === "HEAD") && (route === "/_ping" || route === "/ping")) {
    return { ok: true };
  }
  if (method === "GET" && route === "/version") {
    return { ok: true };
  }
  if (method === "GET" && route === "/info") {
    return { ok: true };
  }
  if (method === "GET" && route.startsWith("/images/") && route.endsWith("/json")) {
    const encoded = route.slice("/images/".length, -"/json".length);
    let name;
    try {
      name = decodeURIComponent(encoded);
    } catch {
      return { ok: false, reason: "image name is not allowed" };
    }
    if (name !== ALLOWED_IMAGE) {
      return { ok: false, reason: `image must be ${ALLOWED_IMAGE}` };
    }
    return { ok: true };
  }
  if (method === "POST" && route === "/containers/create") {
    const problem = createProblem(rawBody);
    if (problem) {
      return { ok: false, reason: problem };
    }
    return { ok: true, create: true };
  }
  const match = route.match(/^\/containers\/([^/]+)(?:\/([^/]+))?$/);
  if (!match || match[1] === "create" || match[1] === "prune" || match[1] === "json") {
    return { ok: false, reason: "docker API request is not allowed" };
  }
  const id = decodeURIComponent(match[1]);
  const action = match[2] || "";
  const allowed =
    (action === "" && method === "DELETE") ||
    (action === "json" && method === "GET") ||
    (action === "logs" && method === "GET") ||
    (action === "start" && method === "POST") ||
    (action === "attach" && method === "POST") ||
    (action === "wait" && method === "POST") ||
    (action === "resize" && method === "POST");
  if (!allowed) {
    return { ok: false, reason: "docker API request is not allowed" };
  }
  if (!knownContainer(ids, id)) {
    return { ok: false, reason: "container was not created through this proxy" };
  }
  return { ok: true, hijack: action === "attach" };
}

export function rememberCreate(ids, target, rawBody) {
  let name = "";
  try {
    name = new URL(target, "http://docker").searchParams.get("name") || "";
  } catch {
    name = "";
  }
  if (name) {
    ids.add(name);
  }
  const text = rawBody.toString("utf8");
  let id = "";
  try {
    const parsed = JSON.parse(text);
    if (typeof parsed.Id === "string") {
      id = parsed.Id;
    }
  } catch {
    const match = text.match(/"Id"\s*:\s*"([a-f0-9]{64})"/);
    id = match ? match[1] : "";
  }
  if (/^[a-f0-9]{64}$/.test(id)) {
    ids.add(id);
  }
}

class ByteReader {
  constructor(socket) {
    this.socket = socket;
    this.chunks = [];
    this.length = 0;
    this.ended = false;
    this.error = null;
    this.wait = null;
    this.onData = (chunk) => {
      this.chunks.push(chunk);
      this.length += chunk.length;
      this.wake();
    };
    this.onEnd = () => {
      this.ended = true;
      this.wake();
    };
    this.onError = (error) => {
      this.error = error;
      this.ended = true;
      this.wake();
    };
    socket.on("data", this.onData);
    socket.on("end", this.onEnd);
    socket.on("error", this.onError);
  }

  wake() {
    const resolve = this.wait;
    if (resolve) {
      this.wait = null;
      resolve();
    }
  }

  signal() {
    return new Promise((resolve) => {
      this.wait = resolve;
    });
  }

  take(count) {
    const all = Buffer.concat(this.chunks);
    const part = all.subarray(0, count);
    const rest = all.subarray(count);
    this.chunks = rest.length ? [rest] : [];
    this.length = rest.length;
    return part;
  }

  async read(count) {
    while (this.length < count) {
      if (this.ended) {
        throw this.error || new Error("socket closed");
      }
      await this.signal();
    }
    return this.take(count);
  }

  async readUntil(marker, limit) {
    while (true) {
      const all = this.length ? Buffer.concat(this.chunks) : Buffer.alloc(0);
      const index = all.indexOf(marker);
      if (index !== -1) {
        this.chunks = [all];
        this.length = all.length;
        return this.take(index + marker.length);
      }
      if (all.length > limit) {
        throw new Error("docker proxy header is too large");
      }
      if (this.ended) {
        throw this.error || new Error("socket closed");
      }
      await this.signal();
    }
  }

  detach() {
    this.socket.off("data", this.onData);
    this.socket.off("end", this.onEnd);
    this.socket.off("error", this.onError);
    const rest = this.length ? Buffer.concat(this.chunks) : Buffer.alloc(0);
    this.chunks = [];
    this.length = 0;
    return rest;
  }
}

function headerMap(headerBuf) {
  const text = headerBuf.toString("latin1");
  const lines = text.split("\r\n");
  const headers = new Map();
  for (const line of lines.slice(1)) {
    if (!line) {
      continue;
    }
    const split = line.indexOf(":");
    if (split === -1) {
      continue;
    }
    headers.set(line.slice(0, split).trim().toLowerCase(), line.slice(split + 1).trim());
  }
  return { start: lines[0], headers };
}

async function readBody(reader, headers) {
  if ((headers.get("transfer-encoding") || "").toLowerCase().includes("chunked")) {
    const parts = [];
    while (true) {
      const line = await reader.readUntil("\r\n", HEADER_LIMIT);
      parts.push(line);
      const size = Number.parseInt(line.toString("latin1").trim().split(";")[0], 16);
      if (!Number.isFinite(size)) {
        throw new Error("bad chunk size");
      }
      if (size === 0) {
        parts.push(await reader.readUntil("\r\n", HEADER_LIMIT));
        break;
      }
      parts.push(await reader.read(size));
      parts.push(await reader.read(2));
    }
    return Buffer.concat(parts);
  }
  const length = headers.has("content-length") ? Number(headers.get("content-length")) : 0;
  if (!Number.isInteger(length) || length < 0 || length > BODY_LIMIT) {
    throw new Error("bad content length");
  }
  if (length === 0) {
    return Buffer.alloc(0);
  }
  return reader.read(length);
}

async function readRequest(reader) {
  const headerBuf = await reader.readUntil("\r\n\r\n", HEADER_LIMIT);
  const { start, headers } = headerMap(headerBuf);
  const match = start.match(/^([A-Z]+)\s+(\S+)\s+HTTP\/1\.[01]$/);
  if (!match) {
    throw new Error("bad request line");
  }
  if ((headers.get("transfer-encoding") || "").toLowerCase().includes("chunked")) {
    throw new Error("chunked requests are not allowed");
  }
  const body = await readBody(reader, headers);
  return {
    method: match[1],
    target: match[2],
    raw: Buffer.concat([headerBuf, body]),
    body,
  };
}

async function readResponseHeaders(reader) {
  const headerBuf = await reader.readUntil("\r\n\r\n", HEADER_LIMIT);
  const { start, headers } = headerMap(headerBuf);
  const match = start.match(/^HTTP\/1\.[01]\s+(\d{3})(?:\s|$)/);
  if (!match) {
    throw new Error("bad response line");
  }
  return { status: Number(match[1]), headerBuf, headers };
}

function streamsUntilClose(target) {
  return /\/(wait|logs)(?:\?|$)/.test(target);
}

function splice(from, to) {
  let pending = 0;
  let ended = false;
  const finish = () => {
    if (ended && pending === 0 && !to.writableEnded) {
      to.end();
    }
  };
  from.on("data", (chunk) => {
    pending += 1;
    const ok = to.write(chunk, () => {
      pending -= 1;
      finish();
    });
    if (!ok) {
      from.pause();
    }
  });
  to.on("drain", () => from.resume());
  from.on("end", () => {
    ended = true;
    finish();
  });
  from.on("error", () => to.destroy());
}

function reject(socket, reason) {
  const payload = JSON.stringify({ message: reason });
  socket.end(
    `HTTP/1.1 403 Forbidden\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(payload)}\r\nConnection: close\r\n\r\n${payload}`,
  );
}

function connectUpstream(path) {
  return new Promise((resolve, rejectPromise) => {
    const socket = createConnection({ path });
    const onError = (error) => {
      socket.off("connect", onConnect);
      rejectPromise(error);
    };
    const onConnect = () => {
      socket.off("error", onError);
      resolve(socket);
    };
    socket.once("error", onError);
    socket.once("connect", onConnect);
  });
}

async function handle(client, upstreamPath, ids) {
  const reader = new ByteReader(client);
  try {
    while (!reader.ended || reader.length > 0) {
      let request;
      try {
        request = await readRequest(reader);
      } catch (error) {
        if (reader.ended && reader.length === 0) {
          return;
        }
        throw error;
      }
      const decision = assessRequest(request.method, request.target, request.body, ids);
      if (process.env.DOCKER_PROXY_LOG) {
        console.error(`${decision.ok ? "allow" : "deny"} ${request.method} ${request.target} ${decision.reason || ""}`);
        if (decision.create || !decision.ok) {
          console.error(request.body.toString("utf8").slice(0, 4000));
        }
      }
      if (!decision.ok) {
        reject(client, decision.reason);
        return;
      }
      const upstream = await connectUpstream(upstreamPath);
      upstream.on("error", () => client.destroy());
      const upstreamReader = new ByteReader(upstream);
      upstream.write(request.raw);
      const response = await readResponseHeaders(upstreamReader);
      if (process.env.DOCKER_PROXY_LOG) {
        console.error(`response ${response.status}`);
      }
      if (response.status === 101 || streamsUntilClose(request.target)) {
        const clientRest = reader.detach();
        const upstreamRest = upstreamReader.detach();
        client.setNoDelay(true);
        upstream.setNoDelay(true);
        client.write(response.headerBuf);
        if (upstreamRest.length) {
          client.write(upstreamRest);
        }
        if (clientRest.length) {
          upstream.write(clientRest);
        }
        splice(client, upstream);
        splice(upstream, client);
        return;
      }
      const close = (response.headers.get("connection") || "").toLowerCase() === "close";
      const chunked = (response.headers.get("transfer-encoding") || "")
        .toLowerCase()
        .includes("chunked");
      let body;
      if (!chunked && !response.headers.has("content-length") && close) {
        const parts = [];
        while (upstreamReader.length > 0 || !upstreamReader.ended) {
          if (upstreamReader.length > 0) {
            parts.push(upstreamReader.take(upstreamReader.length));
          } else {
            await upstreamReader.signal();
          }
        }
        if (upstreamReader.error) {
          throw upstreamReader.error;
        }
        body = parts.length ? Buffer.concat(parts) : Buffer.alloc(0);
      } else {
        body = await readBody(upstreamReader, response.headers);
      }
      if (decision.create && response.status >= 200 && response.status < 300) {
        rememberCreate(ids, request.target, body);
      }
      client.write(Buffer.concat([response.headerBuf, body]));
      upstreamReader.detach();
      upstream.end();
      if (close) {
        client.end();
        return;
      }
    }
  } finally {
    if (!client.writableEnded && client.destroyed) {
      client.destroy();
    }
  }
}

function sameFile(left, right) {
  try {
    return realpathSync(left) === realpathSync(right);
  } catch {
    return false;
  }
}

const invokedDirectly =
  process.argv[1] && sameFile(fileURLToPath(import.meta.url), process.argv[1]);

if (invokedDirectly) {
  const listenPath = process.env.DOCKER_PROXY_LISTEN || "/shared/docker.sock";
  const upstreamPath = process.env.DOCKER_PROXY_UPSTREAM || "/host/docker.sock";
  const ids = new Set();
  try {
    unlinkSync(listenPath);
  } catch {
    // The socket is created on first start.
  }
  const server = createServer({ allowHalfOpen: true }, (client) => {
    client.on("error", () => {});
    handle(client, upstreamPath, ids).catch((error) => {
      console.error(error instanceof Error ? error.message : String(error));
      if (!client.destroyed) {
        client.destroy();
      }
    });
  });
  server.on("error", (error) => {
    console.error(error.message);
    process.exit(1);
  });
  server.listen(listenPath, () => {
    chmodSync(listenPath, 0o660);
  });
}
