# Workflow

One caller. It is a Windmill flow. The flow starts the local image `citation-researcher:1.0.0`, writes `{"question":"..."}` to the container's stdin, and keeps the container's stdout as the flow's JSON result.

Checked against Windmill main (OpenAPI `1.908.1`, `Dockerfile` on `main`, self-host docs) and n8n's current deploy docs (stable image `3.5.6`) on 13 December 2026.

## 1. What v1 does

A reader starts a local Windmill CE stack with `workflow/docker-compose.yml`, imports one flow, and sends one JSON object:

```json
{"question": "What is a manifold?"}
```

The flow's single step runs on the Windmill worker. The worker already contains the Docker client. The step pipes the question object into the image and stores the object's stdout:

```bash
# shellcheck shell=bash
question="$1"
payload=$(jq -nc --arg question "$question" '{question:$question}')
printf '%s' "$payload" | docker run --rm -i citation-researcher:1.0.0 > ./result.json
```

`docker run` has no command after the image name, so the image's `ENTRYPOINT` and `CMD` run as the bootloader built them. The worker's Docker client talks to a proxy, not the host socket. The proxy accepts only `docker run --rm -i citation-researcher:1.0.0`. The tag is still the tag on the host daemon, because the allowed container runs there.

Windmill treats a non-empty `./result.json` in the job directory as the step's JSON result. That file is on the worker, filled by the redirect above. It is the flow result. The sync run API returns that object, and the test copies the response to `workflow/runs/latest.json`.

The dry run proves this with a fixture image built and tagged `citation-researcher:1.0.0` for the length of the test. The fixture reads stdin and writes a fixed output object. It does not call a model.

## 2. What v1 does not do

- It does not build the image, validate a manifest, install hooks, or choose a model.
- It does not call bootloader, runtime, or hooks as programs. The image is the only thing from this repository that it runs.
- It does not add a second step, a child agent, or the full example's `citation-checker`, `source-finder`, or `style-checker`.
- It does not pass `config` (`WIKI_LANG`, `DOCS_TOKEN`, `FILE_TOKEN`, `EXTRA_SOURCES`) or a model credential.
- It does not publish an image, use Windmill Cloud, use n8n, take OAuth, or call a remote MCP server.
- It does not use Windmill's `# sandbox <image>` runtime or the bare `# docker` annotation. Those are different mechanisms, described in section 3.
- It does not set `policy.maxSteps`. That limit stays inside the image. The flow leaves Windmill's own job timeout at the worker default. That timeout is the engine wall-clock limit the manifest schema keeps separate from `maxSteps`.

## 3. Stack, and why

Windmill CE, self-hosted, one flow.

The stack is Postgres plus one Windmill server and one Windmill worker, the image `ghcr.io/windmill-labs/windmill:main` named in upstream `.env`. The worker publishes no extra services (no Caddy, LSP, indexer, or native worker). The server listens on `127.0.0.1:8000`. The worker mounts the host Docker socket. Upstream's compose leaves that mount commented and warns that scripts then have the host daemon; this example is that trusted local case, bound to localhost.

Why this meets the bar:

- The flow file is the caller. Its input schema is the question. Its one step is the `docker run` above. Its return value is the JSON object.
- A test needs no Windmill Cloud account. A fresh instance logs in as `admin@windmill.dev` with the bootstrap password compiled into the image, in the `admins` workspace, until that password is replaced. `POST /api/auth/login` returns the session token as plaintext, and the same value is set as a `token` cookie (OpenAPI `login`).
- The worker image already copies `/usr/local/bin/docker` from `docker:29-dind` and installs `jq`. The step does not need a custom worker image.
- `docker run` with no command override starts the image the bootloader tagged on the host. Crane is not involved, so the image does not have to be in a registry.

n8n can self-host without an account. The current deploy docs (stable `n8nio/n8n` `3.5.6`) default to SQLite, and the server CLI can `import:workflow` and `execute --id`. That is the lighter process, and it still loses the bar:

- The node that can run a command, Execute Command, is disabled by default from n8n 2.0, and it is absent on n8n Cloud. Self-host has to turn it back on.
- A command runs inside the n8n container. The official image does not ship a Docker client. The Execute Command docs show a custom image even to add `curl`, because `apk` was removed.
- `n8n execute` is documented as `n8n execute --id <ID>` with no request body, so the question has to enter some other way after the workflow is imported into n8n's database.

A stock Windmill worker can start the local tag and store the JSON. A stock n8n container cannot.

Two Windmill features look closer and are the wrong caller:

- `# sandbox citation-researcher:1.0.0` pulls the image with `crane` and runs it under nsjail. Crane does not read the host Docker store, so a tag that exists only as a local `docker build` is invisible. An empty script body runs `ENTRYPOINT`+`CMD`, and nsjail's stdin is null. Declaring `question="$1"` makes the body non-empty, and a non-empty body runs `/bin/sh -c` instead of the entrypoint (`backend/windmill-worker/src/docker_v2.rs`). Nsjail is also off unless the worker sets `DISABLE_NSJAIL=false`. The image would need a registry, a shell, and a different input channel.
- A bare `# docker` annotation talks to the daemon with Bollard, then waits for a container whose name is the job id. On success it stores the string `Docker job completed with success exit status`, not the container's JSON.

The caller is ordinary bash on the worker, using the Docker client and `./result.json`. That is the bash result rule: a non-empty `./result.json` is the JSON result.

## 4. Exact interfaces other projects rely on

### Caller

| Piece | Value |
| --- | --- |
| Engine | Windmill CE, workspace `admins` |
| Flow path | `f/manifold/citation_researcher` |
| Run | `POST /api/w/admins/jobs/run_wait_result/f/f/manifold/citation_researcher` |
| Auth | `Authorization: Bearer <token>` from `POST /api/auth/login` |
| Flow input | `{"question": "<non-empty string>"}` |
| Image | `citation-researcher:1.0.0` on the host Docker daemon |
| Build directory | none; this project does not build |
| Container stdin | the same object, `{"question":"<string>"}`, no trailing bytes other than what `jq -nc` emits |
| Container argv | the image `ENTRYPOINT` and `CMD` only |
| Container env | the image's own env only; the caller sets none |
| Container stdout | one JSON value, the manifest `output` object |
| Container stderr | logs; the caller ignores them |
| Exit | `0` on success; any other status fails the Windmill job |
| Stored result | the parsed stdout, as the flow result |
| Reader file | the test writes that response to `workflow/runs/latest.json` |

The `f` in the URL appears twice on purpose. The route is `/jobs/run_wait_result/f/{path}` (`runWaitResultFlowByPath`). The flow's own path is `f/manifold/citation_researcher`.

The image's first login is `admin@windmill.dev` with the bootstrap password compiled into the image. There is no environment variable for it. The test logs in once with that password, replaces it with `POST /api/users/setpassword`, and uses the new password after that. The response body is the token text, not a JSON object. Liveness, with or without a token, is `GET /api/version` (200). Compose does not set that password. `POSTGRES_PASSWORD` is required and has no default.

Create the folder, then the flow:

- `POST /api/w/admins/folders/create` with `{"name":"manifold"}`
- `POST /api/w/admins/flows/create` with `path`, `summary`, `description`, `schema`, and `value` (`createFlow`, 201)

`schema` and `value` are the flow document below. `path` is `f/manifold/citation_researcher`.

### Flow document

This is the only caller. `question="$1"` is the bash signature Windmill parses; the step argument is the flow input.

```yaml
summary: Start citation-researcher
description: Start the citation-researcher image, pass the question, and keep the JSON result.
schema:
  $schema: https://json-schema.org/draft/2020-12/schema
  type: object
  order:
    - question
  properties:
    question:
      type: string
      minLength: 1
      description: Question passed to the image as {"question": ...} on stdin.
  required:
    - question
value:
  modules:
    - id: run
      value:
        type: rawscript
        language: bash
        content: |
          # shellcheck shell=bash
          question="$1"
          payload=$(jq -nc --arg question "$question" '{question:$question}')
          printf '%s' "$payload" | docker run --rm -i citation-researcher:1.0.0 > ./result.json
        input_transforms:
          question:
            type: javascript
            expr: flow_input.question
```

### Image contract the caller assumes

Stdin is one JSON object:

```json
{"question": "What is a manifold?"}
```

`question` is a string of length at least 1. That is `input` on `spec/example/manifest.full.json`. The short example omits `input`; the image this caller starts still accepts this object.

Stdout is one JSON object and no other bytes:

```json
{"answer": "Findings a person can check.", "citations": ["https://example.invalid/source"]}
```

`answer` is a non-empty string. `citations` is an array of non-empty strings. An empty array is valid: the schema does not set `minItems`. Additional properties are invalid. Both example manifests share this `output` object.

The harness may log on stderr. A non-zero exit is a failed run. The caller does not read a file inside the container.

### Fixture the test tags as that image

The fixture is not an agent. Its entrypoint reads stdin, requires a JSON object with a non-empty string `question`, and writes this stdout:

```json
{"answer":"fixture","citations":["fixture"]}
```

Anything else exits non-zero. The test builds it from a heredoc, tags it `citation-researcher:1.0.0` only for the run, and restores any previous image that held that tag.

## 5. Files to create

Implementation creates only these:

| File | Role |
| --- | --- |
| `workflow/docker-compose.yml` | Postgres 16 pinned by digest, Windmill server, one Windmill worker, and a Docker proxy. Server port `127.0.0.1:8000:8000`. `POSTGRES_PASSWORD` is required. The worker does not mount the host Docker socket. Image `ghcr.io/windmill-labs/windmill` pinned by digest for the server, the worker, and the proxy. Database volume is ephemeral. |
| `workflow/docker-proxy.mjs` | Accepts only `docker run --rm -i citation-researcher:1.0.0`. Rejects privileged mode, host mounts, extra capabilities, and other images. |
| `workflow/f/manifold/citation_researcher.flow/flow.yaml` | The flow document in section 4, encoded as JSON so a test can load it with the standard library. JSON is valid YAML, which is the format Windmill stores for this path. |

`workflow/runs/latest.json` is test output, not a source file. No second workflow, no n8n export, no wrapper shell as the caller.

## 6. How it is tested, with the test commands

The test does not call a model. It does not need the real citation-researcher image. It needs Docker, `curl`, `jq`, and `python3`.

From `workflow/`, after the two source files exist:

```bash
# Remember a real image if one is already tagged, then install the fixture.
prev=$(docker image inspect citation-researcher:1.0.0 --format '{{.Id}}' 2>/dev/null || true)
docker build -t citation-researcher-fixture:test - <<'EOF'
FROM python:3.12-alpine
COPY <<'PY' /entrypoint.py
import json, sys
data = json.load(sys.stdin)
question = data.get("question") if isinstance(data, dict) else None
if not isinstance(question, str) or not question:
    sys.exit(1)
json.dump({"answer": "fixture", "citations": ["fixture"]}, sys.stdout)
PY
ENTRYPOINT ["python", "/entrypoint.py"]
EOF
docker tag citation-researcher-fixture:test citation-researcher:1.0.0

docker compose up -d
for i in $(seq 1 60); do
  curl -sf http://127.0.0.1:8000/api/version && break
  sleep 2
done

token=$(curl -sf -X POST http://127.0.0.1:8000/api/auth/login \
  -H 'content-type: application/json' \
  -d '{"email":"admin@windmill.dev","password":"<image bootstrap password>"}')
# Replace that password with POST /api/users/setpassword before running a flow.

curl -sf -X POST http://127.0.0.1:8000/api/w/admins/folders/create \
  -H "authorization: Bearer $token" \
  -H 'content-type: application/json' \
  -d '{"name":"manifold"}' || true
```

The login token is the raw response body. Retry the login until it returns a token; the server can answer `/api/version` before the first migration finishes.

`flow.yaml` is written as JSON, which is valid YAML, so the test loads it with the standard library and posts it. Create returns 201. A later run updates that same path when create answers that the path already exists.

```bash
python3 - "$token" <<'PY'
import json, pathlib, sys, urllib.request
token, doc = sys.argv[1], json.loads(pathlib.Path("f/manifold/citation_researcher.flow/flow.yaml").read_text())
body = json.dumps({
    "path": "f/manifold/citation_researcher",
    "summary": doc["summary"],
    "description": doc["description"],
    "schema": doc["schema"],
    "value": doc["value"],
}).encode()
req = urllib.request.Request(
    "http://127.0.0.1:8000/api/w/admins/flows/create",
    data=body,
    headers={"authorization": f"Bearer {token}", "content-type": "application/json"},
    method="POST",
)
urllib.request.urlopen(req)
PY
```

Then:

```bash
mkdir -p runs
curl -sf --max-time 180 -X POST \
  "http://127.0.0.1:8000/api/w/admins/jobs/run_wait_result/f/f/manifold/citation_researcher" \
  -H "authorization: Bearer $token" \
  -H 'content-type: application/json' \
  -d '{"question":"What is a manifold?"}' \
  -o runs/latest.json

python3 - <<'PY'
import json, pathlib
got = json.loads(pathlib.Path("runs/latest.json").read_text())
assert got == {"answer": "fixture", "citations": ["fixture"]}, got
print(got)
PY
```

Windmill's sync endpoint can answer HTTP 200 with an error object when the job fails. The assertion is the fixture object, so an error body fails the test.

Restore the previous tag when `prev` was non-empty: `docker tag "$prev" citation-researcher:1.0.0`. When it was empty, `docker rmi citation-researcher:1.0.0`. Remove `citation-researcher-fixture:test` either way.

That run shows the flow started the tagged image, passed the question object, and kept the stdout object. A later run against the real image uses the same flow and the same tag. The real image has to meet section 4 without this caller setting a model switch. If the runtime's fake model is already how that image behaves, this flow runs it unchanged.

## 7. Dependencies on the other four projects

Hooks and the runtime are inside the image by the time this project runs. This caller does not pin them and does not invoke them by name.

### Bootloader and citation-researcher

The image this caller starts is whatever those two projects tag `citation-researcher:1.0.0` on the host Docker daemon. Name and version come from the specimen (`citation-researcher`, `1.0.0`). There is no registry name and no build-directory argument.

The image's `ENTRYPOINT` and `CMD` are the harness. This caller appends no arguments, so a harness that rejects unknown argv still runs.

The process reads one JSON object from stdin and writes one JSON object to stdout, as in section 4. Exit 0. Logs, if any, go to stderr.

The short example has no `input` schema. This caller still sends the full example's `{"question": ...}`. The built image accepts that object.

The full example also lists required secrets and child agents. This caller supplies none of them and starts one container. The image has to finish from that stdin alone. Child agents, if the harness runs any, stay inside that container.

The caller never executes `manifold` itself. A default harness whose executable is not named `manifold` is fine, as long as the image entrypoint is that harness.

### Runtime

The workflow test does not inject a model. The fixture image is the stand-in. When the real image is tagged `citation-researcher:1.0.0`, this same `docker run` is the invocation: stdin in, stdout out, no environment added. A fake model the runtime bakes into the image, or selects from data already in the image, works with this caller. A fake model that only runs when the caller sets an environment variable does not run, because this caller sets none.

### Hooks

No dependency. The four hooks run only if the image already contains them.

### Decisions that break citation-researcher

These are the assumptions that disagree with this caller:

- The question arrives as an extra argument, a flag, or an environment variable. It arrives only as the stdin object `{"question":"<string>"}`.
- Stdout may contain logs, a banner, or more than one JSON value. Stdout is the output object alone. Windmill parses the whole capture as one JSON value.
- The result is a file inside the container, such as `./result.json` in the image working directory. The caller never reads a path in the container. `./result.json` in the flow script is the worker job directory, on the outside of `docker run`.
- The image tag is anything other than `citation-researcher:1.0.0`, or the caller pulls it from a registry. The caller runs that local tag and does not pull.
- The caller will pass `DOCS_TOKEN`, `FILE_TOKEN`, or any other `config` name, or will start `citation-checker` as a second step.
- The caller will set a model name, an API key, or a fake-model switch. It sets no environment.
- The harness can ignore stdin because the short manifest omits `input`. This caller still writes the question object to stdin and treats stdout as the answer.

## 8. Risks

- The worker does not mount the host Docker socket. A proxy allows only `docker run --rm -i citation-researcher:1.0.0`, and that container still runs on the host daemon. A bug in the proxy would expose the host socket. The compose file publishes Windmill only on `127.0.0.1`. Replace the image bootstrap password before use. This compose is a local example, not a shared server.
- `ghcr.io/windmill-labs/windmill:main` moves. The implementation records the digest it tested. The OpenAPI used here is `1.908.1`.
- The sync run can return HTTP 200 for a failed job. The test compares the body to the fixture object.
- The fixture and the real image share one tag. The test must put the previous image id back. A reader who interrupts the test can leave the fixture under `citation-researcher:1.0.0`.
- A real image that writes logs to stdout makes `./result.json` invalid and the job fails the same way a bad fixture does. That failure is the contract working.
- Windmill's default job timeout can cut off a real research run. v1 leaves that default in place. Raising it is a one-line follow-up if the real image is slower than the fixture; it is still separate from `policy.maxSteps`.
- Postgres 16 is the test database. Upstream's compose has moved to Postgres 18 with a different data directory. This stack does not reuse their volume.
- The AGPL Windmill server is a local tool the reader runs. It is not linked into the citation-researcher image.
