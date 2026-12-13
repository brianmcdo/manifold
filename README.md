# Manifold

Manifold is a package spec for agents. It is the same idea as the npm package spec: a manifest, a version, pinned dependencies, and an install that produces the same artifact every time. The artifact is one container. The caller sends a payload and reads JSON back.

The caller is whoever holds that container. A durable workflow engine can run it as one step. n8n, Windmill, and Temporal are examples, and so is any other engine with that shape: a unit of work, a payload, a result. Ordinary code can start the container and read the result. The spec does not choose. It keeps the agent out of the caller's process. Retries, timeouts, and approval stay with the caller. An engine already has them. A program that calls the container directly owns them itself.

```mermaid
flowchart LR
  manifest["manifest.json"] --> image["One reproducible image"]
  image --> caller["Workflow engine or code"]
  caller --> result["JSON matching the schema"]
```

`manifest.json` names the agent, the model the author validated, the code it may call, and a JSON Schema for the value it returns. A run starts from the package and the payload it was given. Earlier conversation stays with the caller unless the package asks for it. Inside the image, the model may call tools and continue until the result matches the schema. The caller sees the JSON.

This repository is the spec: the schema, the examples, and the rules for an install. A registry and an installer are separate applications that implement it. They are not in this repository. An agent is not published to npm. npm, PyPI, Cargo, Conan, and Composer show up only when a manifest pins a library the image needs. Two installers that follow the file build the same image. The base image, the provider account behind the model name, and the choice of caller are theirs. The spec calls the installer a bootloader.

## The smallest package

[example/manifest.json](example/manifest.json) is a citation researcher. One version, one model, one pinned dependency, and a result a caller can validate. This is the entire package:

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

`version` is the image tag. Depending on `1.0.0` means running that image. `output` is the public surface. The call is done when the value validates: an `answer`, a list of `citations`, and no other fields. There is no `input` schema, so the caller may pass the question as text. Add `input` when the call should take a typed object. The dependency is a skill, a named capability loaded from a pinned repository. The model is a name, `gpt-4o-mini`. The account that serves it belongs to whoever runs the package.

The commits and package names in the examples are placeholders. They show the shape of a pin.

## Composing packages

A package may name other agents. [example/manifest.full.json](example/manifest.full.json) is the same researcher depending on two more. Each one is installed as its own image. The caller runs it after the parent and passes the researcher's `answer`. The parent image does not start it.

```mermaid
flowchart LR
  question["Question"] --> researcher["citation-researcher"]
  researcher --> checker["citation-checker"]
  researcher --> styleChecker["style-checker"]
```

`citation-checker` tests whether the citations support the answer. `style-checker` tests the house citation style. `EXTRA_SOURCES` is a boolean the operator sets. When it is true, the caller also runs `source-finder`.

The caller draws those edges. In a workflow engine they are the next steps, and a retry, a timeout, or an approval applies to that step alone. In code they are the next calls, and the program decides what a failure means. The package describes each image. It does not describe the graph.

## Pins

A pin is what makes the install reproducible. It does not move. A branch tip can move, so a git pin is a commit. A released library version is already immutable.

A tool is code the model may call while the image is running. An entry in `agents` is another package, installed as its own image. Fetching either one is a pin. Publishing a Manifold agent, and installing it by name, is the registry's job. That registry is a separate application.

A library the image needs, pinned by version:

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

A package pin is `ecosystem`, `name`, and `version`. npm, PyPI, Cargo, Conan, and Composer use that shape, and every package pin in one file uses the same ecosystem, so the image carries one toolchain. A git pin is `forge` (`github`, `gitlab`, or `bitbucket`), `repo` of two or more path segments, and `ref`, a full commit SHA. Add `host` for a private forge. `path` selects a file other than `manifest.json` at the repository root. The installer chooses https or ssh.

`config` names the environment the package requires. A secret is an entry with `"type": "secret"`, such as `DOCS_TOKEN`. The caller stores the value and injects an environment variable of that name. The file can be committed because the values stay in the secret store.

## In this repository

| Path | What it is |
| --- | --- |
| [schema/manifest.schema.json](schema/manifest.schema.json) | The schema an installer validates against. |
| [example/manifest.json](example/manifest.json) | The researcher above. |
| [example/manifest.full.json](example/manifest.full.json) | The same package with every field, including later agents and settings. |
| [docs/manifest.md](docs/manifest.md) | Each field. |
| [docs/bootloader.md](docs/bootloader.md) | What an installer implements, and what it is free to choose. The installer is not in this repository. |
| [docs/decisions/](docs/decisions/) | Why one package is one call, why a pin is a commit, why a silent field belongs to the installer, and why the harness knobs share one object. |
