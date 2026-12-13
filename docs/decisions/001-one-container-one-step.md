# ADR-001: One manifest is one container and one workflow step

## Status

Accepted. [ADR-004](004-distill-the-manifest.md) names the harness fields `policy` and `stop`.

## Date

2026-12-11

## Context

Manifold has to run as one call. A durable workflow engine already makes that call: a unit of work, a payload, a result, plus retries, a timeout, a secret store, and approval. n8n, Windmill, and Temporal are examples. Any engine with that shape qualifies, and so does code that starts the container itself. In that case the program owns retries, the timeout, and approval.

An agent also has a model loop, tools, and other agents it might hand work to. Putting that inner loop and the engine’s graph in the same file forces every engine to grow a second scheduler, or forces the container to schedule work the engine cannot see.

## Decision

One manifest builds one container. The caller invokes that container once. The caller may be a workflow engine or code that starts the container.

`input` and `output` are the call’s public schemas. The harness inside the container owns the model, the tools, the hooks, and `policy`. The caller owns retries, the wall-clock timeout, human approval, and the order of calls.

`agents` names other manifests. The bootloader builds each child as its own container and registers it as its own call, run after the parent. The parent container does not spawn it. `inputProperty` selects which part of the parent output the child receives. `optional` includes the call when a boolean config value is true.

## Alternatives considered

### The parent process spawns child agents

The manifest would carry `blocking`, `immediate`, `hidden`, and `awaitsHuman`, and the harness would start children itself.

A Temporal activity cannot start a child workflow. A container that waits for a person holds a worker for the whole wait. A child that does not block can still be running when the parent output validates and the engine marks the step done. Retries would repeat those side effects.

Rejected. Spawn policy is the engine’s graph, expressed as separate steps.

### The manifest is a workflow graph

Steps, edges, and approval nodes would live in the file.

Each engine already has that graph, and they do not match. A portable file would have to pick one engine’s model or invent a third. The manifest would stop being one agent a person can read through.

Rejected. The file describes the agent. The engine describes the workflow.

### Ship the agent as a library the engine imports

The engine would call a function in its own process.

That ties the agent to one language and one engine, and it pulls the model loop into the workflow worker. The container boundary is what keeps the agent isolated and movable.

Rejected for the portable unit. A library can still be the harness inside the image.

## Consequences

- Human approval belongs to the caller. The manifest has no field for it.
- Fan-out and concurrency limits belong to the caller. The manifest has no instance cap.
- A child that needs the parent’s `answer` runs after the parent, as its own step.
- The activity is meant to finish. Long waits belong to the caller, outside the container.
- The caller may be a workflow engine or code that starts the container. The call is still one payload and one result.
- [docs/bootloader.md](../bootloader.md) tells a bootloader to register children as steps rather than teach the harness to spawn them.
