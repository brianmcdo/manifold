# Manifold

Theorizing the structure of a small, isolated, reusable, portable agent. Input is unstructured. Output is structured.

Small enough to reason about as a whole. Isolated from the caller’s surrounding context. Reusable from one task to the next. Portable from one host to another. What arrives may vary. What the agent returns is fixed.

## manifest.json

One `manifest.json` declares one agent. The file is the contract: identity, the model it was written for, the runtime or harness it runs on, the instructions, the references it may call, and the shape it must return. The host runs it. [schema/manifest.schema.json](schema/manifest.schema.json) is the schema. [example/manifest.json](example/manifest.json) is a small agent. [example/manifest.full.json](example/manifest.full.json) fills every field: the runtime pin, each tool kind, child agents, hooks, and config.

Providers, threads, credentials, storage, and sandboxes stay with the host.

### Identity

| Field | Shape | Meaning |
| --- | --- | --- |
| `name` | string | Agent identifier, kebab-case, such as `citation-researcher`. |
| `description` | string | What a caller or parent agent is told this agent does. |
| `version` | string | Semantic version of this agent, such as `1.0.0`. |
| `author` | string | Who publishes it. |
| `license` | string | License identifier, such as `MIT`. |
| `title` | string | Human label, separate from `name`. |
| `icon` | string | Catalog icon name or emoji. |

### Model

`model` pins the model the author validated. The host maps that pin onto a provider.

| Field | Shape | Meaning |
| --- | --- | --- |
| `id` | string | Model identifier, such as `gpt-4o-mini`. |
| `fallback` | array of strings | Models to try, in order, when `id` fails. Empty or omitted means no fallback. |
| `requires` | array of `"json"`, `"tools"`, `"images"` | Capabilities the host must provide. `json` means the model must be able to return the output schema. |
| `reasoning` | integer, 0 to 100 | How much reasoning to request. The host maps the number onto that model's own setting. Omit it to use the model's default. |
| `providerTools` | array of strings | Tools built into the provider, such as `web_search`. |

### Runtime

`runtime` pins the runtime or harness the author validated. Harness is the same pin: the program that runs this agent. Omit `runtime` and the host chooses the harness. The host obtains the pin from `source`. Providers, threads, credentials, storage, and sandboxes stay with the host.

`source` is a git pin or a package pin, the same shape as a skill or child agent.

| Field | Shape | Meaning |
| --- | --- | --- |
| `source` | object | Git pin or package pin. The host fetches this runtime or harness. |

A git pin names the forge, the repository, and the ref:

```json
{
  "source": {
    "forge": "github",
    "repo": "manifold/runtime",
    "ref": "v1.0.0"
  }
}
```

A package pin uses `ecosystem`, `name`, and `version`:

```json
{
  "source": {
    "ecosystem": "npm",
    "name": "@manifold/runtime",
    "version": "1.0.0"
  }
}
```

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

### Calling

`calling` tells the host how the model may use tools.

| Field | Shape | Default | Meaning |
| --- | --- | --- | --- |
| `toolChoice` | `"auto"`, `"none"`, or `"required"` | `"auto"` | `auto` lets the model decide. `none` forbids tool calls. `required` demands at least one. |
| `parallelToolCalls` | boolean | provider default | Whether the model may call several tools in one step. |

### Grants

`grants` says which host capabilities this agent may use. The host owns the sandbox and the filesystem.

| Field | Shape | Default | Meaning |
| --- | --- | --- | --- |
| `code` | boolean | `false` | The agent may run code in the host sandbox. |
| `files` | boolean | `false` | The agent may read and write files in the host filesystem. |

### Tools

`tools` is an object keyed by tool id. Each value is one reference: a local note, a package, a skill, or an MCP server. Implementations live in that note, package, skill, or server.

Any tool may set `progress` to the name of one short argument. The host shows that argument while the rest of the call is still streaming.

A local tool points at its own notes:

```json
{
  "description": "Search the web for information",
  "usage": "./tools/search/README.md"
}
```

A package tool pins an installable package. `ecosystem` tells the host which package manager to use: `npm` for Node, `pypi` for Python, `cargo` for Rust, `conan` for C++, and `composer` for PHP. `composer` installs from Packagist.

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

A skill sets `type` to `"skill"`. `source` pins the repo or package that contains it. `skill` is the name inside that pin.

| Field | Shape | Meaning |
| --- | --- | --- |
| `type` | `"skill"` | Marks this entry as a skill. |
| `description` | string | What the skill does. |
| `source` | object | A git pin or a package pin. |
| `skill` | string | Skill name inside that repo or package. |

A git pin names the forge. `github`, `gitlab`, and `bitbucket` mean `github.com`, `gitlab.com`, and `bitbucket.org` when `host` is omitted. Set `host` to a hostname for a private forge. `repo` is at least two path segments, so `group/sub/repo` fits. `ref` is a tag, branch, or commit. The host chooses https or ssh.

| Field | Shape | Meaning |
| --- | --- | --- |
| `forge` | `"github"`, `"gitlab"`, or `"bitbucket"` | Forge that hosts the repository. |
| `host` | string | Private forge hostname. Omit for the public site. |
| `repo` | string | Path of two or more segments. |
| `ref` | string | Tag, branch, or commit to pin. |

```json
{
  "type": "skill",
  "description": "Extract citation-backed information from Wikipedia.",
  "source": {
    "forge": "github",
    "repo": "joshuaroll/wikipedia-research-skill",
    "ref": "v1.0.0"
  },
  "skill": "wikipedia-research"
}
```

A package pin uses the same `ecosystem`, `name`, and `version` as a package tool.

```json
{
  "type": "skill",
  "description": "Extract citation-backed information from Wikipedia.",
  "source": {
    "ecosystem": "npm",
    "name": "@joshuaroll/wikipedia-research",
    "version": "1.0.0"
  },
  "skill": "wikipedia-research"
}
```

An MCP tool sets `type` to `"mcp"`. `protocol` is the transport the host must speak. `auth` is the credential expectation. The manifest holds no tokens or secrets. The host obtains them.

| Field | Shape | Meaning |
| --- | --- | --- |
| `protocol` | `"stdio"` or `"streamable-http"` | `stdio` is a subprocess. `streamable-http` is one HTTP endpoint. |
| `package` | object | Required for `stdio`. `ecosystem`, `name`, and `version` of the server package. The host installs it and chooses how to launch it. |
| `url` | string | MCP endpoint. Required for `streamable-http`. |
| `command` | string | Optional executable the host already has. The host uses it instead of launching `package`. |
| `args` | array of strings | Arguments passed to the server. |
| `auth.scheme` | `"none"`, `"env"`, or `"oauth"` | `stdio` uses `none` or `env`. `streamable-http` uses `none` or `oauth`. |
| `auth.description` | string | What the host must supply. Required for `env` and `oauth`. |

```json
{
  "type": "mcp",
  "description": "Search indexed company documents.",
  "protocol": "streamable-http",
  "url": "https://mcp.example.com/docs",
  "auth": {
    "scheme": "oauth",
    "description": "OAuth 2.1 access token for this server. The host obtains it."
  }
}
```

A local server uses `stdio`. The package pin is the dependency. Credentials, when needed, come from the environment:

```json
{
  "type": "mcp",
  "description": "Read files in the workspace.",
  "protocol": "stdio",
  "package": {
    "ecosystem": "npm",
    "name": "@modelcontextprotocol/server-filesystem",
    "version": "2.4.3"
  },
  "args": ["."],
  "auth": {
    "scheme": "env",
    "description": "The host passes credentials in the server environment."
  }
}
```

### Agents

`agents` names child agents. Each child runs in its own context and returns its own validated output. The key is the name the parent uses.

| Field | Shape | Meaning |
| --- | --- | --- |
| `description` | string | What the parent is told this child does. |
| `source` | object | Git pin or package pin. Same fields as a skill `source`. |
| `maxInstances` | integer | Cap on simultaneous instances. Omit for no cap. |
| `blocking` | boolean | When `true`, the parent waits for the child's validated output. Default `false`. |
| `inputProperty` | string | Parent argument that becomes the child's input. |
| `includeText` | boolean | Include the child's text in the result. Default `true`. |
| `includeToolCalls` | boolean | Include the child's tool calls in the result. Default `true`. |
| `includeErrors` | boolean | Include the child's errors in the result. Default `true`. |
| `immediate` | boolean | Spawn the child when the parent starts. Default `false`. |
| `hidden` | boolean | The host may spawn the child. The model does not see it. Default `false`. |
| `optional` | string | Config name. The child is available only when that value is set. |
| `passConfig` | array of strings | Config names copied into the child. A `scoped` value stays on the agent that declared it. |
| `awaitsHuman` | boolean | The host parks the child until a person answers. Default `false`. |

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
| `package` | object | `ecosystem`, `name`, and `version`. Same ecosystems as a package tool. |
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
