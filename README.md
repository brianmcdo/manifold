# Manifold

Manifold is a package format for one small agent.

An agent, in this format, is a program whose judgment comes from a language model. It receives a task, it may call other programs while it works, and it returns JSON. Packaging it follows the same idea as packaging a library: a manifest, a version, pinned dependencies, and an install that rebuilds the same artifact every time. The artifact is one container image, a packaged program that a container runtime can start. Whoever runs the image sends a payload in and reads JSON out.

The program that runs the image is the caller. A durable workflow engine can be the caller, and then the image is one step. n8n, Windmill, and Temporal are examples: each takes a unit of work, hands it a payload, and keeps the result. Any other engine with that shape qualifies. Ordinary code qualifies too. It starts the container and reads the result. The agent runs in the container, and the caller's process stays its own. Retries, timeouts, and a decision to ask a person for approval stay with the caller. An engine already has those controls. A program that starts the container owns them itself.

This page is the overview of that package. [The field guide](docs/manifest.md) defines every field. [The bootloader guide](docs/bootloader.md) says what an installer implements.

## A run

Three roles meet on one file.

The **manifest** is `manifest.json`. The author of the agent writes it. It names the agent, the model the author validated, the code that model may call, and a JSON Schema for the value the run must return. A JSON Schema is a description of a JSON value that a machine can check, so the caller can accept the result when it has the required shape.

The **bootloader** is the installer. It reads the manifest and builds the container image. This repository is the specification for that install. A bootloader is a separate application, and so is a registry that publishes agents and installs them by name.

The **caller** starts the image once. It passes the payload, supplies the settings the manifest named, and reads the JSON result. A workflow step and a process started by ordinary code are both callers. The spec accepts either one.

```mermaid
flowchart LR
  manifest["manifest.json"] --> image["One reproducible image"]
  image --> caller["Workflow engine or code"]
  caller --> result["JSON matching the schema"]
```

Inside the image, a program called the **harness** carries out the run. The harness sends the model its instructions, then the payload. The model may call the tools the manifest installed, and it may do that across several steps. The harness keeps the tool results from this run. The run ends when the result matches the output schema. The caller receives that JSON.

A run starts from the package and the payload it was given. Earlier conversation stays with the caller. The manifest can ask for that history to be included. A workflow step has no caller transcript to include.

The caller's own timeout is a separate limit, measured outside the container. Inside, the harness stops when the result validates. An author who wants a cap on the tool loop sets it on the manifest. The small package below sets no such cap.

## What the install fixes

Two bootloaders that follow the file build the same step from the fields the file states: the name, the model, the pins, the instructions, and the schemas. They may still differ where the file is silent. The base image, the provider account behind the model name, and which caller wraps the container are the bootloader's choices. Authors leave those out so the same file can move from one site to another. [ADR-003](docs/decisions/003-bootloader-defaults.md) records why a silent field belongs to the installer.

Publishing an agent by name, and installing it that way, is a registry's job. Building the image is a bootloader's job. npm, PyPI, Cargo, Conan, and Composer show up in a manifest only as the place to fetch a library the image needs.

## The smallest package

[example/manifest.json](example/manifest.json) is a citation researcher. It is the whole package: one version, one model, one pinned dependency, and a result a caller can validate. Anything the file leaves out takes the bootloader's default. The field guide states each default. [example/manifest.full.json](example/manifest.full.json) is the same agent with every field filled in.

```json
{
  "$schema": "../schema/manifest.schema.json",
  "name": "citation-researcher",
  "description": "Answer a question with citation-backed findings.",
  "version": "1.0.0",
  "author": "manifold",
  "license": "MIT",
  "goals": ["Return findings a person can verify from the citations."],
  "model": {
    "id": "gpt-4o-mini"
  },
  "prompt": "Research the question. Use tools. Return only the output schema.",
  "output": {
    "type": "object",
    "additionalProperties": false,
    "required": ["answer", "citations"],
    "properties": {
      "answer": { "type": "string", "minLength": 1 },
      "citations": {
        "type": "array",
        "items": { "type": "string", "minLength": 1 }
      }
    }
  },
  "tools": {
    "wikipedia-research": {
      "type": "skill",
      "description": "Citation-backed Wikipedia extraction.",
      "source": {
        "forge": "github",
        "repo": "joshuaroll/wikipedia-research-skill",
        "ref": "c0ffee0000000000000000000000000000000002"
      },
      "skill": "wikipedia-research"
    }
  }
}
```

The commits and package names in the examples are placeholders. They show the shape of a pin, which is a dependency locked to something that will still be there on the next build.

`name`, `description`, `version`, `author`, and `license` identify the package. `citation-researcher` is the name a caller uses. The description is what that caller is told this agent does. `version` is `1.0.0`, and that string is the image tag. Depending on `1.0.0` means running that image.

`goals` is an ordered list of outcomes, written apart from the working instruction. The harness sends the goals, then `prompt`, then the input, and then the model may call tools. A package may omit `goals` when the prompt already says the whole job. This one keeps the goal because "return findings a person can verify" is the outcome, and the prompt is how to get there.

`prompt` is the instruction given to the model ahead of the task. A string that starts with `./` or `../` is a path to a text file, resolved from the manifest, and the harness reads that file. Any other string, including the one above, is the instruction itself.

`model.id` is `gpt-4o-mini`, the model the author validated. The file records the name. The account that serves that name, and the key for that account, belong to whoever runs the package. The bootloader maps the name onto a provider. The full example also shows fallback models, a reasoning level from 0 to 100, tools the provider builds in (such as web search), and `images`, a flag that the model must accept images. The small package needs only the name. `images` is the model capability an author states when the task needs it. Listing tools already requires a model that can call tools, so the file has no separate switch for that.

`output` is the public surface of the call. It is a JSON Schema, written in the Draft 2020-12 dialect. `input`, when the file has one, uses the same dialect. The call is done when the value validates: an `answer` string, a list of `citations`, and no further fields. `additionalProperties: false` is what closes the object. The bootloader checks `output`, and `input` when it is present, against that dialect's meta-schema before it publishes the step.

This package has no `input` schema, so the caller may pass the question as ordinary text. Add `input`, also a Draft 2020-12 JSON Schema, when the call should take a typed object, such as `{ "question": "..." }`. A workflow engine publishes `input` and `output` as the contract for the step.

`tools` is what the model may call while the image is running. The only entry is a skill. A skill is a named capability loaded from a pinned repository or a pinned package. Here the name inside that pin is `wikipedia-research`, and the harness offers it to the model under the key `wikipedia-research`. The pin underneath is a git commit: GitHub, a repository path, and the commit itself.

This package also omits `policy` and `runtime`.

`policy` collects the limits on that loop. Each key is optional, and an omitted key takes its default. With the object omitted, the agent receives its prompt, its goals when the file lists them, and the current input. Earlier conversation stays with the caller (`history` defaults to false). Tool results from before this run stay with the caller too (`pastTools` defaults to false). The model decides whether to call a tool (`toolChoice` defaults to `auto`). The file can require a tool call, or forbid one. `code` and `files` allow the model to run code it writes during the run, and to mount a workspace. Both default to false. Packages and servers named in the file run either way. Tool results from the current run stay in the loop until the output validates. `maxSteps`, also inside `policy`, is an optional cap on how many tool-loop steps the container will take. The caller's wall-clock timeout stays outside the container. The field guide lists every key.

`runtime` pins the harness, the program inside the image. Leave it out, and the bootloader uses its default harness. The full example pins one, including the command that image starts.

## The next agent is another call

A package may name other agents. The full example is the same researcher naming further ones. The bootloader builds each of them as its own image. The caller runs that image after the parent, as its own call, and passes the researcher's `answer` into it. The parent container finishes when it returns its own JSON. The caller starts the next container.

```mermaid
flowchart LR
  question["Question"] --> researcher["citation-researcher"]
  researcher --> checker["citation-checker"]
  researcher --> styleChecker["style-checker"]
```

`citation-checker` tests whether the citations support the answer. `style-checker` tests the house citation style. `EXTRA_SOURCES` is a boolean the operator sets on the parent. When that value is true, the caller also runs `source-finder`, which looks for more sources for a claim. When it is false, that call is left out.

The caller draws those edges. In a workflow engine they are the next steps, and a retry, a timeout, or an approval applies to that step alone. In ordinary code they are the next calls, and the program decides what a failure means. The package describes each image. The caller describes the order.

The caller already knows how to order work. Engines differ from one another, so the manifest describes the agent and leaves the order to the caller. [ADR-001](docs/decisions/001-one-container-one-step.md) records that decision: one manifest is one container and one call.

Each child names the environment its own container receives. The workflow sets those values on that child's step. [ADR-004](docs/decisions/004-distill-the-manifest.md) records why those settings are declared on the manifest that uses them.

## Pins

A pin is a dependency that stays where the file left it. Rebuilding the image from the same manifest has to fetch the same code. A branch name or a tag can move between builds, so a git pin is a commit. A released library version is already immutable on the registries this spec targets. When the file omits a package hash, the bootloader still resolves the version and records the digest in the image, so a later rebuild can match it. That record covers the rare case where a registry serves a different artifact for the same version.

A tool is code the model may call during the run. An entry under `agents` is another package, built as its own image. When either one comes from git or from a package registry, that fetch is a pin. A note that already lives beside the manifest is copied in, and needs no pin. Installing a Manifold agent by its package name is the registry's job.

A library the image needs, pinned by the version a registry will still serve:

```json
{
  "description": "Search the web for information",
  "package": {
    "ecosystem": "npm",
    "name": "@manifold/search",
    "version": "1.2.0"
  }
}
```

Another agent, pinned at a commit:

```json
{
  "description": "Check the answer against the house citation style.",
  "source": {
    "forge": "bitbucket",
    "repo": "manifold/style-checker",
    "ref": "c0ffee0000000000000000000000000000000004"
  }
}
```

A package pin is three fields: `ecosystem`, `name`, and `version`. npm, PyPI, Cargo, Conan, and Composer all use that shape. Every package pin in one file uses the same ecosystem, so the image carries one toolchain for everything it fetches that way.

An optional `integrity` field is a content hash of the package, written as `sha256-`, `sha384-`, or `sha512-` followed by the digest. When the author sets it, the bootloader verifies the download. When the author leaves it out, the bootloader resolves `version` and stores the digest in the image.

A git pin is `forge`, `repo`, and `ref`. `forge` is `github`, `gitlab`, or `bitbucket`, meaning github.com, gitlab.com, or bitbucket.org. `repo` is a path of two or more segments, so a nested group such as `research/agents/citation-checker` fits. `ref` is the commit SHA in lowercase, 40 or 64 hexadecimal digits. Add `host` when the repository lives on a private forge. Add `path` when the manifest sits somewhere other than `manifest.json` at the repository root. The bootloader chooses https or ssh. The pin tells it where to look, and which commit to fetch.

The model can be given four kinds of tool, and the full example includes each one.

A local tool is a note copied into the image beside the manifest. The harness reads that note to the model as the tool's instructions. There is no package to fetch.

A package tool is a library pinned by version. The bootloader installs it, and the harness runs the package's command.

A skill, as in the small package, is a named capability inside a git pin or a package pin. The file names the pin and the skill name. How that name is laid out on disk is the bootloader's convention.

An MCP server is a separate program the model can call, speaking the Model Context Protocol. One kind runs as a process inside the image, over that process's standard input and output, from a package the bootloader installed. The settings named for that process are environment variables injected into it. The other kind is an HTTPS endpoint that stays outside the image. The caller allows the container to reach that address. Named settings on that server are what the bootloader uses to obtain an OAuth token. When the OAuth client comes from the site, the manifest says so and names no setting. The file holds no token. The bootloader obtains the credential.

One tool, if it is a local note, a package, or a skill, may be marked `stop`. When the model calls that tool, the harness ends the loop and validates the result against `output`. At most one tool is marked that way. An MCP server publishes its own tools at runtime, so it is never the tool that ends the loop.

`config` is the list of settings the package requires. Each entry has a name, a type, and a description. The bootloader injects the value as an environment variable of that same name. A type of `secret`, such as `DOCS_TOKEN`, means the value lives in the caller's secret store. A type of `text` is an ordinary setting, such as a Wikipedia language code. A type of `boolean` is a flag, such as `EXTRA_SOURCES`. The manifest can be committed and reviewed because it holds the names and the descriptions. The values stay in the store. [ADR-002](docs/decisions/002-pins-and-secrets.md) records why a pin is a commit, and why a secret stays out of the file.

A child agent declares `config` again in its own manifest for whatever that child needs. A later step that needs `WIKI_LANG` says so in its own file. The workflow sets the variable on that step.

Hooks are optional. A hook is a pinned package that runs at one moment: before a model request, before a tool call, after a tool call returns, or before the result is accepted. The bootloader installs those packages into the image. The harness runs them only for that agent. The full example has one of each. The same one-ecosystem rule applies to hook packages as to tools.

## In this repository

| Path | What it is |
| --- | --- |
| [schema/manifest.schema.json](schema/manifest.schema.json) | The schema a bootloader validates a manifest against. |
| [example/manifest.json](example/manifest.json) | The citation researcher above, short enough to read at a glance. |
| [example/manifest.full.json](example/manifest.full.json) | The same package with every field: the harness pin, policy, each kind of tool, later agents, hooks, and settings. |
| [docs/manifest.md](docs/manifest.md) | The field guide. Open it when you need the shape of a field, a default, or a check the schema alone cannot express. |
| [docs/bootloader.md](docs/bootloader.md) | What an installer must do, what it may choose, and what it must refuse to guess. The installer is a separate application. |
| [docs/decisions/](docs/decisions/) | Why one package is one call, why a pin is a commit, why a silent field belongs to the installer, and why the loop limits share one object. |
