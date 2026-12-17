# Workflow

One Windmill CE caller. The flow `f/manifold/citation_researcher` starts the image `citation-researcher:1.0.0`, writes `{"question":"..."}` to the container's stdin, and keeps the JSON object on stdout. It passes no extra arguments and no environment. It does not build the agent.

The flow document is `f/manifold/citation_researcher.flow/flow.yaml`. Compose runs Postgres 16, a Windmill server on `127.0.0.1:8000`, one worker, and a Docker proxy. The server, the worker, and the proxy are `ghcr.io/windmill-labs/windmill@sha256:494a922f17f278028def5cd73380732522aa9aa20118a7a4536738ca56f7ab34`.

Set `POSTGRES_PASSWORD` before `docker compose up`. Compose has no default. Postgres and the Windmill `DATABASE_URL` both use that value.

This Windmill image seeds `admin@windmill.dev` from a password compiled into the image. It has no environment variable for that password. After the server is up, change it with `POST /api/users/setpassword` before running a flow. Do not leave the image bootstrap password in place.

## Host Docker socket

The worker does not mount the host Docker socket. It uses a proxy that accepts only `docker run --rm -i citation-researcher:1.0.0` and rejects privileged mode, host mounts, extra capabilities, and other images. That container still runs on the host Docker daemon, so a job on this worker can start that image on the host. A bug in the proxy would expose the host socket.

```sh
npm install --prefix workflow
npm test --prefix workflow
```

The test generates a Postgres password, replaces the image bootstrap password, tags a fixture image as `citation-researcher:1.0.0` for the run, restores any previous tag, and writes the flow result to `runs/latest.json`. When `docker info` fails, that test skips.
