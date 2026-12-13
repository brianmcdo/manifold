# ADR-003: Omitted fields take the bootloader’s defaults

## Status

Accepted. [ADR-004](004-distill-the-manifest.md) makes `goals` optional and folds the harness knobs into `policy`.

## Date

2026-12-11

## Context

The same agent should run under more than one bootloader and more than one caller. Sites differ in base image, provider account, git transport, skill layout, and how they wrap a container. A caller may be a workflow engine, such as n8n, Windmill, or Temporal, or code that starts the container.

If the manifest states all of that, every agent restates site policy and only runs where that policy was copied. If the manifest states none of it, two bootloaders can disagree on the entrypoint, the pins, and the step contract, and the file is no longer portable.

## Decision

Required fields are the portable contract: identity, model, prompt, and output, plus any reference the author wrote down. `goals` belongs in the file when the author lists outcomes separately from the prompt.

Omitted optional fields take the bootloader’s configuration. That includes the harness when `runtime` is omitted, the base image, https or ssh, the provider account behind `model.id`, the mapping of `reasoning`, the on-disk layout of a `skill` name, and the engine adapter.

Silence is allowed for site policy. It is not allowed for a load-bearing identity. A git harness names `command`. A pin names a commit or a package version. `input` and `output` are the schemas the engine publishes. `config` names are the environment variables the container receives. The checks in the [field guide](../manifest.md#bootloader-checks) are part of the contract even where JSON Schema cannot state them.

## Alternatives considered

### Specify the provider, base image, temperature, and engine in every manifest

A file would rebuild identically on any machine that can read it.

It would also name one vendor’s account and one engine’s API. Moving the agent would mean editing the agent. Site policy would be copied into every file.

Rejected. Those choices are bootloader settings.

### Require every optional field

The short example would restate defaults that are the same for every agent on a site: tool choice, closed context, empty grants, an empty hook list.

Rejected. Defaults keep the file small. The schema and the field guide state what the default is when the behavior is part of the agent, and the bootloader’s configuration states it when the behavior is part of the site.

## Consequences

- [example/manifest.json](../../example/manifest.json) omits `runtime`, `input`, `policy`, and `config` on purpose. A bootloader still has to run it.
- Two bootloaders may wrap that file for different engines and still agree on the skill pin, the prompt, and the output schema.
- They may disagree on the base image and the provider account. That disagreement is the point of the default.
- A bootloader that guesses a missing `command` or a missing tool executable is outside this decision. Two tools marked `stop` is an invalid manifest. See [the bootloader guide](../bootloader.md).
