# Workflow

One Windmill CE caller. The flow `f/manifold/citation_researcher` starts the image `citation-researcher:1.0.0`, writes `{"question":"..."}` to the container's stdin, and keeps the JSON object on stdout. It passes no extra arguments and no environment. It does not build the agent.

The flow document is `f/manifold/citation_researcher.flow/flow.yaml`. Compose runs Postgres 16, a Windmill server on `127.0.0.1:8000`, and one worker. The server and the worker are `ghcr.io/windmill-labs/windmill@sha256:494a922f17f278028def5cd73380732522aa9aa20118a7a4536738ca56f7ab34`. The worker mounts the host Docker socket.

```sh
npm install --prefix workflow
npm test --prefix workflow
```

The test needs a running Docker daemon. It tags a fixture image as `citation-researcher:1.0.0` for the run, restores any previous tag, and writes the flow result to `runs/latest.json`. When `docker info` fails, that test skips.
