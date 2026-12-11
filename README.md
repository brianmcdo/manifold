# Agentz

Theorizing the structure of a small, isolated, reusable, portable agent. Input is unstructured. Output is structured.

Small enough to reason about as a whole. Isolated from the caller’s surrounding context. Reusable from one task to the next. Portable from one host to another. What arrives may vary. What the agent returns is fixed.

## manifest.json

`manifest.json` declares the agent. Identity and intent are top-level fields. Capabilities live in `tools`, keyed by id.

| Field | Shape | Meaning |
| --- | --- | --- |
| `name` | string | Agent name. |
| `description` | string | What the agent is for. |
| `version` | string | Version of this agent. |
| `author` | string | Who publishes it. |
| `license` | string | License identifier, such as `MIT`. |
| `model` | string | Model the agent runs on. |
| `goals` | array of strings | Outcomes the agent is aimed at, in order. |
| `tools` | object | Named tools. Each key is a tool id. |

Each value in `tools` is either a local tool or an external skill.

A local tool has a short description and a `usage` path to its own notes:

```json
{
  "description": "Search the web for information",
  "usage": "./tools/search/README.md"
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
