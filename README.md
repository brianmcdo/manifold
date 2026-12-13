# Manifold

Manifold is a spec for packaging an agent so someone else can run it, pin it, and build on it.

A `manifest.json` names the agent, pins the model, states the prompt, declares the JSON it accepts and returns, and lists the tools and other agents it is built from. Version that file, and another agent can depend on it.

## Three files

- [`schema/manifest.schema.json`](schema/manifest.schema.json) is the spec. A manifest is valid when it validates against this schema.
- [`example/manifest.json`](example/manifest.json) is a short, valid manifest. Read it first.
- [`example/manifest.full.json`](example/manifest.full.json) is the same agent with every optional section filled in.

## A manifest you can read

`citation-researcher` takes a question and returns an answer with citations. The only dependency is a Wikipedia skill, pinned to a commit.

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

`name`, `version`, `description`, `author`, and `license` identify the agent. `model` is the model the author validated. `goals` and `prompt` are the instruction: the harness sends goals, then the prompt, then the input. `output` is a JSON Schema, the shape a caller can build on. `tools` lists what the agent is built from. Here, that is a skill pinned to a commit.

That file is enough to share. The rest of the format is there when the agent needs it.

## The same agent, fully specified

[`example/manifest.full.json`](example/manifest.full.json) keeps this identity and fills in the optional sections:

- **Model.** Fallbacks, image input, a reasoning value, and a provider tool.
- **Runtime.** The harness, pinned to a commit, plus the command the image starts. Omit `runtime` and the bootloader uses its default harness.
- **Input.** A JSON Schema for the question. Omit `input` when the agent takes no structured input. Omit `goals` when the prompt is the whole instruction.
- **Policy.** Loop limits, tool use, caller context, and container permissions. Omit `maxSteps` for no manifest step cap. The engine's wall-clock timeout is separate.
- **Tools.** A local path, a package, a skill, and MCP servers over stdio and HTTPS. One tool sets `stop`: the harness ends the tool loop when the model calls it, then validates the result against `output`.
- **Agents.** Child manifests pinned to a git repository or a package. The engine passes one property of this agent's output in as each child's input. One child runs only when a boolean config value is true.
- **Hooks.** Packages on `before_model`, `before_tool`, `after_tool`, and `before_return`.
- **Config.** Text, secrets, and booleans the caller supplies. Stdio servers receive the named variables in the process environment. An HTTPS server uses them to obtain an OAuth token.

## How one agent depends on another

`agents` is the dependency field for other manifests. Each entry has a `source`:

- A package: `ecosystem`, `name`, and an exact semver. Set `integrity` to an SRI digest (`sha256`, `sha384`, or `sha512`) and the bootloader verifies the bytes. Omit it and the bootloader resolves the version and records the digest in the image.
- A git pin: `forge` (`github`, `gitlab`, or `bitbucket`), `repo`, and `ref`. `ref` is a 40- or 64-character lowercase commit SHA. Omit `host` for github.com, gitlab.com, or bitbucket.org. The bootloader chooses https or ssh.

`path` selects the manifest file inside that pin. It defaults to `manifest.json` at the root.

The same two source shapes pin skills and the harness.

## What every manifest includes

- `name`, a kebab-case identifier
- `description`, `version`, `author`, and `license`
- `model`, with at least an `id`
- `prompt`, instruction text or a path starting with `./` or `../`, resolved from the manifest
- `output`, a Draft 2020-12 JSON Schema

The bootloader validates `input` and `output` against that meta-schema and publishes them as the step contract. [`schema/manifest.schema.json`](schema/manifest.schema.json) is the contract for the manifest around them.
