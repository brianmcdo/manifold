# Agentz

Theorizing the structure of a small, isolated, reusable, portable agent. Input is unstructured. Output is structured.

Small enough to reason about as a whole. Isolated from the caller’s surrounding context. Reusable from one task to the next. Portable from one host to another. What arrives may vary. What the agent returns is fixed.

## manifest.json

One `manifest.json` declares one agent. The file is the contract: identity, the model it was written for, the instructions, the references it may call, and the shape it must return. The host runs it. [schema/manifest.schema.json](schema/manifest.schema.json) is the schema. [example/manifest.json](example/manifest.json) is one agent.

The field set is adapted from the [Standard Agent Spec](https://standardagentspec.org/). Providers, threads, credentials, storage, and sandboxes stay with the host.

### Identity

| Field | Shape | Meaning |
| --- | --- | --- |
| `name` | string | Agent identifier, kebab-case, such as `citation-researcher`. |
| `description` | string | What a caller or parent agent is told this agent does. |
| `version` | string | Semantic version of this agent, such as `1.0.0`. |
| `author` | string | Who publishes it. |
| `license` | string | License identifier, such as `MIT`. |

### Model

`model` pins the model the author validated. The host maps that pin onto a provider.

| Field | Shape | Meaning |
| --- | --- | --- |
| `id` | string | Model identifier, such as `gpt-4o-mini`. |
| `fallback` | array of strings | Models to try, in order, when `id` fails. Empty or omitted means no fallback. |
| `requires` | array of `"json"`, `"tools"`, `"images"` | Capabilities the host must provide. `json` means the model must be able to return the output schema. |

### Prompt and goals

`prompt` is the system instruction. A string that starts with `./` or `../` is a path to a text file, resolved from the manifest. Any other string is the instruction itself.

`goals` is an ordered array of outcome strings. They are part of the instructions, ahead of the tool loop.

### Output

`output` is a JSON Schema. The run ends when the model's result validates against it. That schema is the agent's fixed return.

`input` is optional. Omit it when the caller may send unstructured text. Set it when a parent agent should pass a typed object.

### Bounds

`bounds` caps the tool loop. The host still stops early when `output` validates.

| Field | Shape | Meaning |
| --- | --- | --- |
| `maxSteps` | integer | Maximum tool-loop steps. Required when `bounds` is present. |
| `stopTool` | string | End the run when the model calls this tool. The value is a key in `tools`. |

### Context

Context is closed unless the manifest opens it. Omitted `context` means both flags are false: the agent receives its prompt, its goals, and the current input.

| Field | Shape | Default | Meaning |
| --- | --- | --- | --- |
| `history` | boolean | `false` | Include the caller conversation. |
| `pastTools` | boolean | `false` | Include earlier tool results. |

### Tools

`tools` is an object keyed by tool id. Each value is one reference: a local note, a package, or a skill. Implementations live in that note, package, or skill.

A local tool points at its own notes:

```json
{
  "description": "Search the web for information",
  "usage": "./tools/search/README.md"
}
```

A package tool pins an installable package:

```json
{
  "description": "Search the web for information",
  "package": "@agentz/search",
  "version": "1.2.0"
}
```

A skill sets `type` to `"skill"` and pins a skill in another repository:

| Field | Shape | Meaning |
| --- | --- | --- |
| `type` | `"skill"` | Marks this entry as a skill. |
| `description` | string | What the skill does. |
| `source` | string | Repository that contains it, as `owner/repo`. |
| `skill` | string | Skill name inside that repository. |
| `ref` | string | Version or git ref to pin, such as `v1.0.0`. |

```json
{
  "type": "skill",
  "description": "Extract citation-backed information from Wikipedia.",
  "source": "joshuaroll/wikipedia-research-skill",
  "skill": "wikipedia-research",
  "ref": "v1.0.0"
}
```

### Agents

`agents` names child agents. Each child runs in its own context and returns its own validated output. The key is the name the parent uses.

| Field | Shape | Meaning |
| --- | --- | --- |
| `description` | string | What the parent is told this child does. |
| `source` | string | Repository that contains the child, as `owner/repo`. |
| `ref` | string | Version or git ref to pin. |
| `maxInstances` | integer | Cap on simultaneous instances. Omit for no cap. |
| `blocking` | boolean | When `true`, the parent waits for the child's validated output. Default `false`. |

### Hooks

`hooks` is an array of package references. Each hook attaches to one point. Hook packages are installed with the agent and run only for that agent.

| `on` | When it runs |
| --- | --- |
| `before_model` | Compact or filter context before a model request. |
| `before_tool` | Before a tool call runs. |
| `after_tool` | After a tool call returns. |
| `before_return` | Before the output is accepted. Last chance to coerce or reject it. |

| Field | Shape | Meaning |
| --- | --- | --- |
| `id` | string | Hook id inside the package. |
| `package` | string | Package name. |
| `version` | string | Package version to pin. |
| `on` | string | One of the four points above. |

### Config

`config` declares values the host must supply. The manifest holds names and descriptions. The host supplies the values.

| Field | Shape | Meaning |
| --- | --- | --- |
| `name` | string | Variable name, such as `WIKI_LANG`. |
| `type` | `"text"` or `"secret"` | `secret` is stored encrypted by the host. |
| `required` | boolean | The run waits until the host resolves this name. |
| `description` | string | What the value is for. |
| `scoped` | boolean | When `true`, the value is set on this agent and is not inherited from a parent. Default `false`. |
