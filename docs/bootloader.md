# Bootloader

A bootloader is the program that reads a manifest and produces something a workflow engine can run. This repository defines that input. It does not include a bootloader.

Two bootloaders should build the same step from the explicit fields. They may differ where the manifest is silent. That split is [ADR-003](decisions/003-bootloader-defaults.md).

## What it must do

1. Validate the file against [schema/manifest.schema.json](../schema/manifest.schema.json), then apply the [bootloader checks](manifest.md#bootloader-checks).
2. Resolve every git pin at its commit SHA, and every package pin at its `version`. When `integrity` is set, verify that digest. When it is omitted, resolve the version and record the digest in the image so a later rebuild can match.
3. Build one image. Every package pin in the file uses one ecosystem, so the image carries one toolchain. Copy local `usage` notes and prompt files in beside the manifest. Install package tools, stdio MCP servers, hook packages, and the harness.
4. Start the harness with `runtime.command` when the pin is git. For a package harness, use `command` when it is set, otherwise the package executable. When `runtime` is omitted, use the bootloader’s default harness.
5. Register one engine step. Publish `input` and `output` as Draft 2020-12 schemas. `output` is the success result. Present each `config` entry as a value the operator must supply. Inject the resolved values into the container as environment variables of the same name. Keep `secret` values in the engine’s secret store.
6. For each entry in `agents`, build that manifest as its own image and register it as its own step. The engine runs the child after the parent. Pass the parent output, or the `inputProperty` of that output, as the child input. Include the step only when `optional` names a boolean config whose value is true. Copy `passConfig` names into the child environment when the [scoped rules](manifest.md#config) allow it.
7. Wire `auth.config` for MCP servers. For `stdio` with scheme `env`, those names are variables in the server process. For `streamable-http` with scheme `oauth`, those names are the credentials used to obtain the token. The HTTP endpoint stays outside the image. The engine allows egress to that URL, and to the model provider.

At run time the engine starts the container with the step payload and the injected environment. The harness sends `goals`, then `prompt`, then the input. It keeps tool results from this run. It stops when `output` validates, or when the model calls `stopTool` and the result then validates. `maxSteps` caps the loop inside the container. The engine’s wall-clock timeout is separate.

## What it may decide

These are bootloader settings. Authors omit them so the file can move from one site to another.

| Choice | Guidance in the manifest |
| --- | --- |
| Default harness and base image | Used when `runtime` is omitted. |
| Provider account for `model.id` | The file names the model. The bootloader maps it and holds the API key. |
| https or ssh for a git fetch | The pin names the forge, repository, and commit. |
| How `reasoning` maps onto a model | An integer from 0 to 100, or the model default when omitted. |
| How a `skill` name is found inside its pin | The file names the skill. The layout is the bootloader’s convention. |
| Engine adapter | The same image can be an n8n node, a Windmill job, or a Temporal activity. |
| Wall-clock timeout, retries, and human approval | The engine already has these. The manifest does not. |
| Where secret values live | The container sees them as environment variables named in `config`. |

`grants.code` allows the model to run code it writes. Packages and MCP servers declared in the file are installed software and run either way. `grants.files` mounts a workspace for the harness and those tools.

## What it must not invent

The manifest does not describe a second scheduler inside the container. The parent image does not spawn children, park for a person, or decide whether to wait. Those policies belong to the engine that already runs the workflow. See [ADR-001](decisions/001-one-container-one-step.md).

A missing entrypoint is also not a default. A git `runtime` without `command`, a package that publishes no executable, or a `stopTool` that is not a tool id is an invalid manifest. Reject it rather than guessing a command.
