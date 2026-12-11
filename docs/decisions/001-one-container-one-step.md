# ADR-001: One manifest is one container and one workflow step

## Status

Accepted

## Date

2026-12-11

## Context

Manifold has to run inside workflow engines such as n8n, Windmill, and Temporal. Those engines already call a unit of work with a payload and wait for a result. They already retry, time out, store secrets, ask a person for approval, and connect steps.

An agent also has a model loop, tools, and other agents it might hand work to. Putting that inner loop and the engine’s graph in the same file forces every engine to grow a second scheduler, or forces the container to schedule work the engine cannot see.

## Decision

One manifest builds one container. The engine calls that container once.

`input` and `output` are the step’s public schemas. The harness inside the container owns the model, the tools, the hooks, and `bounds`. The engine owns retries, the wall-clock timeout, human approval, and the order of steps.

`agents` names other manifests. The bootloader builds each child as its own container and registers it as its own step, run after the parent. The parent container does not spawn it. `inputProperty` selects which part of the parent output the child receives. `optional` includes the step when a boolean config value is true.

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

- Human approval is an engine step. The manifest has no field for it.
- Fan-out and concurrency limits are engine settings. The manifest has no instance cap.
- A child that needs the parent’s `answer` runs after the parent, as its own step.
- The activity is meant to finish. Long waits belong to the engine, outside the container.
- [docs/bootloader.md](../bootloader.md) tells a bootloader to register children as steps rather than teach the harness to spawn them.
