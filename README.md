# Manifold

Manifold is the contract for one small agent: a single `manifest.json` that a bootloader can build into a container and a workflow engine can call as one step.

The agent is small enough to read as a whole, isolated from the caller’s other context, reusable across workflows, and portable across bootloaders. What the step receives may vary. What it returns is a JSON Schema.

This repository is that contract. It does not ship a bootloader, a harness, or an adapter for any engine.

## Why it exists

An agent usually arrives glued to the product that runs it. The provider account, the chat thread, the credential store, the sandbox, and the tool loop are one pile. That pile does not travel. A workflow in n8n, Windmill, or Temporal needs something it can place on a canvas the way it places any other step: a fixed input, a fixed output, and a way to supply secrets.

Manifold pulls the portable slice into one file. The bootloader turns the file into an image and registers the step. The engine calls the image once. The model loop stays inside the container, where the workflow does not have to understand it.

Four tests decide what belongs in the file:

| Test | What it means |
| --- | --- |
| Small | One file describes one agent. A person can read the short example straight through. |
| Isolated | A run starts from the prompt, the goals, and this input. Caller history stays closed unless the manifest opens it. |
| Reusable | The same file is a step in more than one workflow. |
| Portable | The file does not name a provider account, an engine, or a machine. Those are bootloader settings. |

## Three roles

| Role | What it does |
| --- | --- |
| Bootloader | Reads the manifest, resolves pins, builds the image, injects configuration, and registers the step. Omitted optional fields take the bootloader’s own settings. |
| Harness | The process inside the container. It runs the model, the tools, the hooks, and the step limit. |
| Engine | Calls the container once. It owns retries, the wall-clock timeout, the secret store, human approval, and the graph of steps. |

The same manifest can target different engines because the engine adapter is part of the bootloader, not part of the file.

## What the file owns

One `manifest.json` is one agent and one image.

| Piece | What it fixes |
| --- | --- |
| Identity | Name, description, and version. The version is the image tag. |
| `model` | The model the author validated, plus fallbacks and any extra capabilities. |
| `runtime` | The harness, when the author needs a specific one. Omit it and the bootloader uses its default. |
| `goals`, `prompt` | The instructions. The harness sends goals, then the prompt, then the input. |
| `input`, `output` | The step contract the engine publishes. `output` is required. The run ends when a result validates against it. |
| `tools` | Notes, packages, skills, and MCP servers the image installs, or an HTTPS server that stays outside the image. |
| `agents` | Other manifests. The bootloader builds each as its own image. The engine runs it as a later step. |
| `hooks` | Packages the harness runs at fixed points inside this container. |
| `config` | Names the bootloader must resolve. Each name is an environment variable. The file holds no secret values. |
| `bounds`, `grants`, `context`, `calling` | Limits and switches for the loop inside the container. |

Every field, default, and pin shape is in the [field guide](docs/manifest.md). [schema/manifest.schema.json](schema/manifest.schema.json) is the machine-readable contract.

## What the file leaves out

The bootloader and the engine keep the parts that change from site to site:

- Provider accounts and API keys
- Chat threads, memory, and other storage
- The sandbox implementation and the base image
- Whether a git fetch uses https or ssh
- How a reasoning level maps onto a given model
- The engine’s retries, wall-clock timeout, and human-approval UI
- The adapter that turns the container into an n8n node, a Windmill job, or a Temporal activity

Where the manifest is explicit, bootloaders should agree. Where it is silent, they may differ. [Bootloader defaults](docs/decisions/003-bootloader-defaults.md) is that split.

## From the file to a step

[example/manifest.json](example/manifest.json) is the whole idea in one screen. `citation-researcher` takes a question, uses one pinned skill, and returns an `answer` plus `citations`. It names no provider, no secret, and no engine.

1. The bootloader validates the file against the schema and fetches `wikipedia-research` at the pinned commit.
2. `runtime` is omitted, so the bootloader’s default harness becomes the process in the image.
3. `input` is omitted, so the engine may pass the question as text. `output` is the result shape the engine publishes. Extra properties fail validation.
4. The engine starts the container with that text. The harness sends the goal, the prompt, and the text, then lets the model call the skill.
5. Tool results from this run stay in the loop. When the model returns an object that matches `output`, the harness stops and the engine marks the step done.

[example/manifest.full.json](example/manifest.full.json) fills every field and still describes one agent: one npm toolchain, one harness command, and child manifests that become later steps. `citation-checker` and `style-checker` receive the `answer`. `source-finder` is included only when the boolean `EXTRA_SOURCES` is true. `FILE_TOKEN` and `DOCS_TOKEN` are names the bootloader injects. They are not values in the file.

## This repository

| Path | What it is |
| --- | --- |
| [schema/manifest.schema.json](schema/manifest.schema.json) | The contract. |
| [example/manifest.json](example/manifest.json) | The short citation researcher. Read this first. |
| [example/manifest.full.json](example/manifest.full.json) | Every field, each tool kind, child images, hooks, and config. |
| [docs/manifest.md](docs/manifest.md) | Field guide. |
| [docs/bootloader.md](docs/bootloader.md) | What a bootloader implements, and what it is free to decide. |
| [docs/decisions/001-one-container-one-step.md](docs/decisions/001-one-container-one-step.md) | Why one file is one container and one step, and why children are later steps. |
| [docs/decisions/002-pins-and-secrets.md](docs/decisions/002-pins-and-secrets.md) | Why a pin is a commit, and why the file holds names instead of tokens. |
| [docs/decisions/003-bootloader-defaults.md](docs/decisions/003-bootloader-defaults.md) | Why omitted fields belong to the bootloader, and which omissions are still invalid. |
