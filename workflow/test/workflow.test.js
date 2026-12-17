import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { ALLOWED_IMAGE, assessRequest, rememberCreate } from "../docker-proxy.mjs";

const workflowDir = fileURLToPath(new URL("../", import.meta.url));
const flowPath = fileURLToPath(
  new URL("../f/manifold/citation_researcher.flow/flow.yaml", import.meta.url),
);
const composePath = fileURLToPath(new URL("../docker-compose.yml", import.meta.url));
const latestPath = fileURLToPath(new URL("../runs/latest.json", import.meta.url));

const RUN_SCRIPT = `# shellcheck shell=bash
question="$1"
payload=$(jq -nc --arg question "$question" '{question:$question}')
printf '%s' "$payload" | docker run --rm -i citation-researcher:1.0.0 > ./result.json
`;

const FIXTURE_DOCKERFILE = `FROM python:3.12-alpine
COPY <<'PY' /entrypoint.py
import json, sys
data = json.load(sys.stdin)
question = data.get("question") if isinstance(data, dict) else None
if not isinstance(question, str) or not question:
    sys.exit(1)
json.dump({"answer": "fixture", "citations": ["fixture"]}, sys.stdout, separators=(",", ":"))
PY
ENTRYPOINT ["python", "/entrypoint.py"]
`;

const FIXTURE_STDOUT = '{"answer":"fixture","citations":["fixture"]}';
const IMAGE_BOOTSTRAP_PASSWORD = "changeme";
const POSTGRES_PASSWORD_ENV = "${POSTGRES_PASSWORD:?POSTGRES_PASSWORD is required}";
const DATABASE_URL = `postgres://postgres:${POSTGRES_PASSWORD_ENV}@db/windmill?sslmode=disable`;
const WORKER_COMMAND =
  'for i in $(seq 1 100); do if [ -S /shared/docker.sock ]; then ln -sfn /shared/docker.sock /var/run/docker.sock && exec windmill; fi; sleep 0.1; done; echo "filtered docker socket was not created" >&2; exit 1';

function windmillStack(image, dbImage) {
  return {
    services: {
      db: {
        image: dbImage,
        environment: {
          POSTGRES_PASSWORD: POSTGRES_PASSWORD_ENV,
          POSTGRES_DB: "windmill",
        },
        volumes: ["/var/lib/postgresql/data"],
        healthcheck: {
          test: ["CMD-SHELL", "pg_isready -U postgres"],
          interval: "5s",
          timeout: "5s",
          retries: 20,
        },
      },
      docker_proxy: {
        image,
        command: ["node", "/docker-proxy.mjs"],
        volumes: [
          "./docker-proxy.mjs:/docker-proxy.mjs:ro",
          "/var/run/docker.sock:/host/docker.sock",
          "filtered_docker:/shared",
        ],
      },
      windmill_server: {
        image,
        ports: ["127.0.0.1:8000:8000"],
        environment: {
          DATABASE_URL,
          MODE: "server",
        },
        depends_on: {
          db: { condition: "service_healthy" },
        },
      },
      windmill_worker: {
        image,
        command: ["bash", "-c", WORKER_COMMAND],
        environment: {
          MODE: "worker",
          WORKER_GROUP: "default",
          DATABASE_URL,
        },
        volumes: ["filtered_docker:/shared"],
        depends_on: {
          db: { condition: "service_healthy" },
          docker_proxy: { condition: "service_started" },
        },
      },
    },
    volumes: {
      filtered_docker: {},
    },
  };
}

function dockerInfoSkipReason() {
  const result = spawnSync("docker", ["info"], {
    encoding: "utf8",
    timeout: 15000,
  });
  if (result.status === 0) {
    return false;
  }
  const detail = (
    result.stderr ||
    result.stdout ||
    result.error?.message ||
    `exit ${result.status}`
  )
    .trim()
    .split("\n")[0];
  return `docker info failed: ${detail}`;
}

function run(command, args, extra = {}) {
  const result = spawnSync(command, args, {
    cwd: workflowDir,
    encoding: "utf8",
    stdio: "inherit",
    ...extra,
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(" ")} exited ${result.status}`);
  }
}

function imageId(name) {
  const result = spawnSync(
    "docker",
    ["image", "inspect", name, "--format", "{{.Id}}"],
    { encoding: "utf8" },
  );
  if (result.status !== 0) {
    return "";
  }
  return result.stdout.trim();
}

function runImage(stdin) {
  return spawnSync("docker", ["run", "--rm", "-i", "citation-researcher:1.0.0"], {
    input: stdin,
    encoding: "utf8",
  });
}

function delay(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function bearerToken(body) {
  const text = body.trim();
  if (!text) {
    return "";
  }
  try {
    const parsed = JSON.parse(text);
    if (typeof parsed === "string") {
      return parsed.trim();
    }
    return "";
  } catch {
    return text;
  }
}

async function waitForVersion() {
  let last = "no response";
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const response = await fetch("http://127.0.0.1:8000/api/version");
      if (response.ok) {
        return;
      }
      last = `HTTP ${response.status}`;
    } catch (error) {
      last = error instanceof Error ? error.message : String(error);
    }
    await delay(2000);
  }
  const status = spawnSync("docker", ["compose", "ps"], {
    cwd: workflowDir,
    encoding: "utf8",
  });
  throw new Error(
    `GET /api/version did not return 200 within 120s (${last})\n${status.stdout || ""}${status.stderr || ""}`,
  );
}

async function loginOnce(password) {
  const response = await fetch("http://127.0.0.1:8000/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email: "admin@windmill.dev",
      password,
    }),
  });
  const text = await response.text();
  const token = response.ok ? bearerToken(text) : "";
  return { ok: response.ok && Boolean(token), status: response.status, token };
}

async function login(password) {
  let last = "no token";
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const result = await loginOnce(password);
      if (result.ok && result.token) {
        return result.token;
      }
      last = `HTTP ${result.status}`;
    } catch (error) {
      last = error instanceof Error ? error.message : String(error);
    }
    await delay(2000);
  }
  throw new Error(`POST /api/auth/login did not return a token (${last})`);
}

async function setPassword(token, password) {
  const result = await postJson("http://127.0.0.1:8000/api/users/setpassword", token, {
    password,
  });
  if (result.status !== 200) {
    throw new Error(`POST /api/users/setpassword HTTP ${result.status}: ${result.text}`);
  }
}

async function postJson(url, token, body) {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
  return { status: response.status, text: await response.text() };
}

async function ensureFlow(token) {
  const folder = await postJson(
    "http://127.0.0.1:8000/api/w/admins/folders/create",
    token,
    { name: "manifold" },
  );
  if (folder.status !== 200 && folder.status !== 201 && !/exist/i.test(folder.text)) {
    throw new Error(`create folder HTTP ${folder.status}: ${folder.text}`);
  }

  const doc = JSON.parse(readFileSync(flowPath, "utf8"));
  const flowBody = {
    path: "f/manifold/citation_researcher",
    summary: doc.summary,
    description: doc.description,
    schema: doc.schema,
    value: doc.value,
  };
  const created = await postJson(
    "http://127.0.0.1:8000/api/w/admins/flows/create",
    token,
    flowBody,
  );
  if (created.status === 201) {
    return;
  }
  const updated = await postJson(
    "http://127.0.0.1:8000/api/w/admins/flows/update/f/manifold/citation_researcher",
    token,
    flowBody,
  );
  if (updated.status !== 200) {
    throw new Error(
      `create flow HTTP ${created.status}: ${created.text}\nupdate flow HTTP ${updated.status}: ${updated.text}`,
    );
  }
}

async function runFlow(token) {
  const response = await fetch(
    "http://127.0.0.1:8000/api/w/admins/jobs/run_wait_result/f/f/manifold/citation_researcher",
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ question: "What is a manifold?" }),
      signal: AbortSignal.timeout(180000),
    },
  );
  const text = await response.text();
  mkdirSync(fileURLToPath(new URL("../runs/", import.meta.url)), { recursive: true });
  writeFileSync(latestPath, text);
  if (!response.ok) {
    throw new Error(`run HTTP ${response.status}: ${text}`);
  }
  assert.deepEqual(JSON.parse(readFileSync(latestPath, "utf8")), {
    answer: "fixture",
    citations: ["fixture"],
  });
}

function restoreCitationTag(prev) {
  if (prev) {
    run("docker", ["tag", prev, "citation-researcher:1.0.0"]);
  } else {
    run("docker", ["rmi", "citation-researcher:1.0.0"]);
  }
  run("docker", ["rmi", "citation-researcher-fixture:test"]);
}

test("flow document starts citation-researcher with the question on stdin", () => {
  const doc = JSON.parse(readFileSync(flowPath, "utf8"));
  assert.deepEqual(doc, {
    summary: "Start citation-researcher",
    description:
      "Start the citation-researcher image, pass the question, and keep the JSON result.",
    schema: {
      $schema: "https://json-schema.org/draft/2020-12/schema",
      type: "object",
      order: ["question"],
      properties: {
        question: {
          type: "string",
          minLength: 1,
          description:
            'Question passed to the image as {"question": ...} on stdin.',
        },
      },
      required: ["question"],
    },
    value: {
      modules: [
        {
          id: "run",
          value: {
            type: "rawscript",
            language: "bash",
            content: RUN_SCRIPT,
            input_transforms: {
              question: {
                type: "javascript",
                expr: "flow_input.question",
              },
            },
          },
        },
      ],
    },
  });
  assert.doesNotMatch(readFileSync(flowPath, "utf8"), /MANIFOLD_MODEL_CMD/);
});

test("compose file runs Postgres 16 and Windmill CE on localhost", () => {
  const text = readFileSync(composePath, "utf8");
  const compose = JSON.parse(text);
  const image = compose.services.windmill_server.image;
  const dbImage = compose.services.db.image;
  assert.match(
    image,
    /^ghcr\.io\/windmill-labs\/windmill@sha256:[a-f0-9]{64}$/,
  );
  assert.match(dbImage, /^postgres@sha256:[a-f0-9]{64}$/);
  assert.deepEqual(compose, windmillStack(image, dbImage));
  assert.equal(compose.services.docker_proxy.image, image);
  assert.equal(compose.services.windmill_worker.image, image);
  assert.doesNotMatch(text, /:main/);
  assert.doesNotMatch(text, /MANIFOLD_MODEL_CMD/);
  assert.doesNotMatch(text, /changeme/);
  assert.doesNotMatch(text, /postgres:16/);
});

test(
  "workflow run keeps the fixture stdout",
  { timeout: 1200000, skip: dockerInfoSkipReason() },
  async () => {
    const prev = imageId("citation-researcher:1.0.0");
    const previousLatest = readFileSync(latestPath);
    const postgresPassword = randomBytes(18).toString("hex");
    const adminPassword = randomBytes(18).toString("hex");
    const composeEnv = { ...process.env, POSTGRES_PASSWORD: postgresPassword };
    delete composeEnv.MANIFOLD_MODEL_CMD;
    let built = false;
    let tagged = false;
    let started = false;
    try {
      const buildEnv = { ...process.env, DOCKER_BUILDKIT: "1" };
      delete buildEnv.MANIFOLD_MODEL_CMD;
      run("docker", ["build", "-t", "citation-researcher-fixture:test", "-"], {
        input: FIXTURE_DOCKERFILE,
        env: buildEnv,
        stdio: ["pipe", "inherit", "inherit"],
      });
      built = true;
      run("docker", [
        "tag",
        "citation-researcher-fixture:test",
        "citation-researcher:1.0.0",
      ]);
      tagged = true;

      const missing = runImage("{}");
      assert.notEqual(missing.status, 0);
      const empty = runImage('{"question":""}');
      assert.notEqual(empty.status, 0);
      const accepted = runImage('{"question":"What is a manifold?"}');
      assert.equal(accepted.status, 0);
      assert.equal(accepted.stdout, FIXTURE_STDOUT);

      started = true;
      run("docker", ["compose", "up", "-d"], { env: composeEnv });
      await waitForVersion();
      const bootstrap = await login(IMAGE_BOOTSTRAP_PASSWORD);
      await setPassword(bootstrap, adminPassword);
      const rejected = await loginOnce(IMAGE_BOOTSTRAP_PASSWORD);
      assert.equal(rejected.ok, false);
      assert.equal(rejected.token, "");
      const token = await login(adminPassword);
      await ensureFlow(token);
      await runFlow(token);
    } finally {
      try {
        writeFileSync(latestPath, previousLatest);
        if (started) {
          run("docker", ["compose", "down", "-v"], { env: composeEnv });
        }
      } finally {
        if (tagged) {
          restoreCitationTag(prev);
          assert.equal(imageId("citation-researcher:1.0.0"), prev);
          assert.equal(imageId("citation-researcher-fixture:test"), "");
        } else if (built) {
          run("docker", ["rmi", "citation-researcher-fixture:test"]);
        }
      }
    }
  },
);

function createBody(mutate) {
  const value = {
    Image: ALLOWED_IMAGE,
    Entrypoint: null,
    Cmd: null,
    User: "",
    WorkingDir: "",
    Volumes: {},
    HostConfig: {
      Privileged: false,
      Binds: null,
      Mounts: null,
      CapAdd: null,
      PidMode: "",
      NetworkMode: "default",
      AutoRemove: true,
    },
  };
  mutate(value);
  return Buffer.from(JSON.stringify(value));
}

test("docker proxy allows only the contracted run", () => {
  const ids = new Set();
  assert.equal(assessRequest("POST", "/v1.57/containers/create", createBody(() => {}), ids).ok, true);
  assert.equal(
    assessRequest("POST", "/v1.57/containers/create", createBody((body) => {
      body.HostConfig.Privileged = true;
    }), ids).reason,
    "host config field Privileged is not allowed",
  );
  assert.equal(
    assessRequest("POST", "/v1.57/containers/create", createBody((body) => {
      body.HostConfig.Binds = ["/:/host"];
    }), ids).ok,
    false,
  );
  assert.equal(
    assessRequest("POST", "/v1.57/containers/create", createBody((body) => {
      body.HostConfig.Mounts = [{ Type: "bind", Source: "/", Target: "/host" }];
    }), ids).ok,
    false,
  );
  assert.equal(
    assessRequest("POST", "/v1.57/containers/create", createBody((body) => {
      body.HostConfig.CapAdd = ["CAP_SYS_ADMIN"];
    }), ids).ok,
    false,
  );
  assert.equal(
    assessRequest("POST", "/v1.57/containers/create", createBody((body) => {
      body.HostConfig.PidMode = "host";
    }), ids).ok,
    false,
  );
  assert.equal(
    assessRequest("POST", "/v1.57/containers/create", createBody((body) => {
      body.HostConfig.NetworkMode = "host";
    }), ids).ok,
    false,
  );
  assert.equal(
    assessRequest("POST", "/v1.57/containers/create", createBody((body) => {
      body.Entrypoint = ["/bin/sh"];
    }), ids).ok,
    false,
  );
  assert.equal(
    assessRequest("POST", "/v1.57/containers/create", createBody((body) => {
      body.Cmd = ["true"];
    }), ids).ok,
    false,
  );
  assert.equal(
    assessRequest("POST", "/v1.57/containers/create", createBody((body) => {
      body.Image = "node:22-slim";
    }), ids).ok,
    false,
  );
  assert.equal(
    assessRequest("GET", `/v1.57/images/${encodeURIComponent(ALLOWED_IMAGE)}/json`, Buffer.alloc(0), ids).ok,
    true,
  );
  assert.equal(
    assessRequest("GET", "/v1.57/images/node:22-slim/json", Buffer.alloc(0), ids).ok,
    false,
  );
  assert.equal(
    assessRequest("POST", `/v1.57/containers/${"a".repeat(64)}/exec`, Buffer.alloc(0), ids).ok,
    false,
  );

  const id = "c".repeat(64);
  rememberCreate(
    ids,
    "/v1.57/containers/create",
    Buffer.from(`58\r\n{"Id":"${id}","Warnings":[]}\n\r\n0\r\n\r\n`),
  );
  assert.equal(assessRequest("POST", `/v1.57/containers/${id}/start`, Buffer.alloc(0), ids).ok, true);
  assert.equal(assessRequest("POST", `/v1.57/containers/${"d".repeat(64)}/start`, Buffer.alloc(0), ids).ok, false);
  assert.equal(assessRequest("POST", `/v1.57/containers/${id.slice(0, 12)}/attach?stream=1`, Buffer.alloc(0), ids).ok, true);
});
