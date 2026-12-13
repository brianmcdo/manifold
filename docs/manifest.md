# Manifest

Field guide for one `manifest.json`. [schema/manifest.schema.json](../schema/manifest.schema.json) is the contract. [example/manifest.json](../example/manifest.json) is a small agent. [example/manifest.full.json](../example/manifest.full.json) fills every field: the runtime pin, policy, each tool kind, child images, hooks, and config. The [overview](../README.md) explains what the file is for. This repository is that spec. A registry and an installer that publish and fetch agents are separate applications.

Providers, threads, credentials, storage, and sandboxes stay with the bootloader. The manifest holds no tokens or secrets.

## manifest.json

One `manifest.json` declares one agent. The file is the contract: identity, the model it was written for, the harness it runs on, the instructions, the references it may call, and the shape it must return. The bootloader builds it. The harness runs it. The engine accepts the result.

### Identity

| Field | Shape | Meaning |
| --- | --- | --- |
| `name` | string | Agent identifier, kebab-case, such as `citation-researcher`. |
| `description` | string | What a caller or parent agent is told this agent does. |
| `version` | string | Semantic version of this agent, such as `1.0.0`. The image tag. |
| `author` | string | Who publishes it. |
| `license` | string | License identifier, such as `MIT`. |
| `title` | string | Human label, separate from `name`. |
| `icon` | string | Catalog icon name or emoji. |

### Model

`model` pins the model the author validated. The bootloader maps that pin onto a provider. The harness tries each `fallback` id, in order, when the provider cannot serve the current one. A non-empty `tools` object or `providerTools` list means the model must accept tool calls. `images` means it must accept images. The output schema already requires JSON.

| Field | Shape | Meaning |
| --- | --- | --- |
| `id` | string | Model identifier, such as `gpt-4o-mini`. |
| `fallback` | array of strings | Models to try, in order, when `id` cannot be served. Empty or omitted means no fallback. |
| `images` | boolean | The model must accept images. Default `false`. |
| `reasoning` | integer, 0 to 100 | How much reasoning to request. The harness maps the number onto that model's own setting. Omit it to use the model's default. |
| `providerTools` | array of strings | Tools built into the provider, such as `web_search`. |

### Runtime

`runtime` pins the harness the author validated. Omit `runtime` and the bootloader uses its default harness. The bootloader installs `source` and starts the process.

A git pin requires `command`, the executable the image starts. A package pin uses that package’s executable unless `command` overrides it. `args` are the arguments.

`source` is a git pin or a package pin, the same shape as a skill or child agent.

| Field | Shape | Meaning |
| --- | --- | --- |
| `source` | object | Git pin or package pin. |
| `command` | string | Executable the image starts. Required for a git pin. |
| `args` | array of strings | Arguments passed to `command`. |

A git pin names the forge, the repository, and the commit:

```json
{
  "source": {
    "forge": "github",
    "repo": "manifold/runtime",
    "ref": "c0ffee0000000000000000000000000000000001"
  },
  "command": "manifold",
  "args": ["--manifest", "manifest.json"]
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

`goals` is an ordered array of outcome strings. Omit it when the prompt is the whole instruction. When it is present, the harness sends `goals`, then `prompt`, then the input, ahead of the tool loop. When it is omitted, the harness sends `prompt`, then the input.

### Output

`output` is a Draft 2020-12 JSON Schema. The harness ends the tool loop when the result validates against it. The engine publishes `input` and `output` as the step contract. Close an object with `additionalProperties: false` when the payload is fixed.

`input` is optional. Omit it when the caller may send unstructured text. Set it when the engine should pass a typed object.

The bootloader validates both documents against the Draft 2020-12 meta-schema before it publishes the step.

### Policy

`policy` is the loop limit, how the model may call tools, what caller context is open, and what the container may do beyond the tools the manifest installs. Omit the object, or omit a key, and that key takes its default. The engine’s own timeout is separate. The harness still stops early when `output` validates. The bootloader owns the sandbox and the filesystem, and it always allows egress to the model provider.

Context stays closed unless the manifest opens it. Omitted `history` and `pastTools` mean the agent receives its prompt, its goals when set, and the current input. The harness always keeps tool results from the current run. A workflow step has no caller transcript.

| Field | Shape | Default | Meaning |
| --- | --- | --- | --- |
| `maxSteps` | integer | none | Maximum tool-loop steps. Omit it for no manifest step cap. |
| `toolChoice` | `"auto"`, `"none"`, or `"required"` | `"auto"` | `auto` lets the model decide. `none` forbids tool calls. `required` demands at least one. |
| `parallelToolCalls` | boolean | provider default | Whether the model may call several tools in one step. |
| `history` | boolean | `false` | Include a caller transcript when the engine has one. |
| `pastTools` | boolean | `false` | Include tool results from the caller, before this run. |
| `code` | boolean | `false` | The model may run code it writes in the container. Installed packages and MCP servers run when this is false. |
| `files` | boolean | `false` | Mount a workspace the harness and its tools can use. |

### Tools

`tools` is an object keyed by tool id. Each value is one reference: a local note, a package, a skill, or an MCP server.

Every package pin in the manifest uses the same `ecosystem`, so the image carries one toolchain. The ecosystems are `npm`, `pypi`, `cargo`, `conan`, and `composer`.

A local tool, a package tool, or a skill may set `progress` to the name of one short argument. The harness shows that argument while the rest of the call is still streaming. An MCP server publishes its own tools at runtime and has no single progress argument.

The same three may set `stop` to true. The harness stops the tool loop when the model calls that tool, then validates the result against `output`. At most one tool sets `stop`. An MCP server cannot be that tool, because it publishes its own tools.

A local tool is a note the image copies in beside the manifest. The harness reads that note to the model as the tool’s instructions.

```json
{
  "description": "Search the web for information",
  "usage": "./tools/search/README.md"
}
```

A package tool is an executable the bootloader installs and the harness invokes. The executable is the package’s default command. `integrity` is an optional SRI digest (`sha256-`, `sha384-`, or `sha512-`). When it is set, the bootloader verifies the package. When it is omitted, the bootloader resolves `version` and records the digest in the image.

```json
{
  "description": "Search the web for information",
  "package": {
    "ecosystem": "npm",
    "name": "@manifold/search",
    "version": "1.2.0",
    "integrity": "sha256-0123456789abcdef0123456789abcdef0123456789abcde="
  }
}
```

A skill sets `type` to `"skill"`. `source` pins the repo or package that contains it. `skill` is the name inside that pin. The bootloader loads the skill of that name.

| Field | Shape | Meaning |
| --- | --- | --- |
| `type` | `"skill"` | Marks this entry as a skill. |
| `description` | string | What the skill does. |
| `source` | object | A git pin or a package pin. |
| `skill` | string | Skill name inside that repo or package. |

A git pin names the forge. `github`, `gitlab`, and `bitbucket` mean `github.com`, `gitlab.com`, and `bitbucket.org` when `host` is omitted. Set `host` to a hostname for a private forge. `repo` is at least two path segments, so `group/sub/repo` fits. `ref` is a lowercase commit SHA, 40 or 64 hex digits. A tag or a branch is not a pin. The bootloader chooses https or ssh.

| Field | Shape | Meaning |
| --- | --- | --- |
| `forge` | `"github"`, `"gitlab"`, or `"bitbucket"` | Forge that hosts the repository. |
| `host` | string | Private forge hostname. Omit for the public site. |
| `repo` | string | Path of two or more segments. |
| `ref` | string | Lowercase commit SHA. |

```json
{
  "type": "skill",
  "description": "Extract citation-backed information from Wikipedia.",
  "source": {
    "forge": "github",
    "repo": "joshuaroll/wikipedia-research-skill",
    "ref": "c0ffee0000000000000000000000000000000002"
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

An MCP tool sets `type` to `"mcp"`. `protocol` is the transport the harness must speak. `config` names entries from the manifest `config`. The manifest holds no tokens or secrets. The bootloader obtains them.

On `stdio`, `config` is the variables injected into the server process. Omit it when the server needs none. On `streamable-http`, `config` is the names the bootloader uses to obtain an OAuth token. A list there means OAuth, so `oauth` may be omitted. Set `oauth` to true and omit `config` when the server requires OAuth and the bootloader supplies the client from the site.

| Field | Shape | Meaning |
| --- | --- | --- |
| `protocol` | `"stdio"` or `"streamable-http"` | `stdio` is a process in the image. `streamable-http` is an HTTPS endpoint outside the image. |
| `package` | object | Required for `stdio`. `ecosystem`, `name`, and `version` of the server package. The bootloader installs it. |
| `command` | string | Executable to run after `package` is installed. Omit it and the bootloader runs the package executable. |
| `args` | array of strings | Arguments passed to that executable. |
| `url` | string | HTTPS MCP endpoint. Required for `streamable-http`. |
| `config` | array of config names | `stdio`: variables injected into the server. `streamable-http`: names used to obtain the OAuth token. |
| `oauth` | boolean | `streamable-http` only. `true` with no `config` means the bootloader supplies the client. |

`stdio` installs the package, then execs `command` or the package executable:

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
  "command": "mcp-server-filesystem",
  "args": ["."],
  "config": ["FILE_TOKEN"]
}
```

An HTTP server stays outside the image. The engine must allow egress to `url`.

```json
{
  "type": "mcp",
  "description": "Search indexed company documents.",
  "protocol": "streamable-http",
  "url": "https://mcp.example.com/docs",
  "config": ["DOCS_TOKEN"]
}
```

An HTTP server whose client lives at the site names no variables:

```json
{
  "type": "mcp",
  "description": "Search indexed company documents.",
  "protocol": "streamable-http",
  "url": "https://mcp.example.com/docs",
  "oauth": true
}
```

### Agents

`agents` names child manifests. The key is the step id. The bootloader builds each child as its own container. The engine runs that container as its own step, after the parent, and passes the child’s validated output onward. The parent container does not spawn it.

| Field | Shape | Meaning |
| --- | --- | --- |
| `description` | string | What the engine is told this step does. |
| `source` | object | Git pin or package pin. Same fields as a skill `source`. |
| `path` | string | Manifest file inside the pin. Omit it for `manifest.json` at the root. |
| `inputProperty` | string | Property of the parent output the engine passes as the child input. Omit it and the engine passes the parent output object. |
| `optional` | string | Name of a boolean `config` entry. The engine includes the step when that value is true. |

A child names its own `config`. The workflow sets those values on that step. The parent does not copy its environment into the child.

### Hooks

`hooks` is an array of package references. Each hook attaches to one point. The bootloader installs hook packages into the image. The harness runs them only for that agent. The same `ecosystem` rule as tools applies.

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

`config` declares values the bootloader must supply. The manifest holds names and descriptions. The bootloader injects each value as an environment variable of that name. A `secret` is stored in the engine’s secret store.

| Field | Shape | Meaning |
| --- | --- | --- |
| `name` | string | Variable name, such as `WIKI_LANG`. |
| `type` | `"text"`, `"secret"`, or `"boolean"` | `secret` is stored in the engine’s secret store. `boolean` is a step flag. |
| `required` | boolean | The run waits until the bootloader resolves this name. |
| `description` | string | What the value is for. |

Each manifest names the variables its own container receives. A later step that needs `WIKI_LANG` declares `WIKI_LANG` in its own file.

### Bootloader checks

The schema cannot express all of these. The bootloader rejects a manifest that fails one.

- `input` and `output` are valid Draft 2020-12 JSON Schemas.
- At most one tool sets `stop` to true, and that tool is a local note, a package, or a skill.
- `policy.toolChoice` of `none` is invalid when a tool sets `stop`, because the model cannot call the tool that ends the loop.
- `oauth` set to false on a `streamable-http` server that also lists `config` is invalid. A `config` list on that protocol means OAuth.
- Every package pin uses the same `ecosystem`.
- `config` names are unique.
- Tool ids and agent ids do not overlap.
- A tool’s `config` names, and `optional`, each name a `config` entry.
- `optional` names a `boolean` entry. The engine includes that step when the value is true.
