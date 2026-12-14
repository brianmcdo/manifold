import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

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

function windmillStack(image) {
  return {
    services: {
      db: {
        image: "postgres:16",
        environment: {
          POSTGRES_PASSWORD: "changeme",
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
      windmill_server: {
        image,
        ports: ["127.0.0.1:8000:8000"],
        environment: {
          DATABASE_URL: "postgres://postgres:changeme@db/windmill?sslmode=disable",
          MODE: "server",
        },
        depends_on: {
          db: { condition: "service_healthy" },
        },
      },
      windmill_worker: {
        image,
        environment: {
          MODE: "worker",
          WORKER_GROUP: "default",
          DATABASE_URL: "postgres://postgres:changeme@db/windmill?sslmode=disable",
        },
        volumes: ["/var/run/docker.sock:/var/run/docker.sock"],
        depends_on: {
          db: { condition: "service_healthy" },
        },
      },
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

async function login() {
  let last = "no token";
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const response = await fetch("http://127.0.0.1:8000/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: "admin@windmill.dev",
          password: "changeme",
        }),
      });
      const token = bearerToken(await response.text());
      if (response.ok && token) {
        return token;
      }
      last = `HTTP ${response.status}`;
    } catch (error) {
      last = error instanceof Error ? error.message : String(error);
    }
    await delay(2000);
  }
  throw new Error(`POST /api/auth/login did not return a token (${last})`);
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
  const compose = JSON.parse(readFileSync(composePath, "utf8"));
  const image = compose.services.windmill_server.image;
  assert.match(
    image,
    /^ghcr\.io\/windmill-labs\/windmill@sha256:[a-f0-9]{64}$/,
  );
  assert.deepEqual(compose, windmillStack(image));
  assert.doesNotMatch(readFileSync(composePath, "utf8"), /:main/);
  assert.doesNotMatch(readFileSync(composePath, "utf8"), /MANIFOLD_MODEL_CMD/);
});

test(
  "workflow run keeps the fixture stdout",
  { timeout: 1200000, skip: dockerInfoSkipReason() },
  async () => {
    const prev = imageId("citation-researcher:1.0.0");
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
      run("docker", ["compose", "up", "-d"]);
      await waitForVersion();
      const token = await login();
      await ensureFlow(token);
      await runFlow(token);
    } finally {
      try {
        if (started) {
          run("docker", ["compose", "down", "-v"]);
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
