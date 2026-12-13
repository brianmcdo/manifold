# Bootloader

A bootloader is the installer. It reads a manifest and produces a container a caller can run. The caller may be a workflow engine or ordinary code. n8n, Windmill, and Temporal are examples of engines, not a requirement. This repository is the spec for that input. It does not include a bootloader, a registry, or an installer. A registry that publishes agents is a separate application.

Two bootloaders should build the same step from the explicit fields. They may differ where the manifest is silent. That split is [ADR-003](decisions/003-bootloader-defaults.md).

## What it must do

1. Validate the file against [schema/manifest.schema.json](../schema/manifest.schema.json), then apply the [bootloader checks](manifest.md#bootloader-checks).
2. Resolve every git pin at its commit SHA, and every package pin at its `version`. When `integrity` is set, verify that digest. When it is omitted, resolve the version and record the digest in the image so a later rebuild can match.
3. Build one image. Every package pin in the file uses one ecosystem, so the image carries one toolchain. Copy local `usage` notes and prompt files in beside the manifest. Install package tools, stdio MCP servers, hook packages, and the harness.
4. Start the harness with `runtime.command` when the pin is git. For a package harness, use `command` when it is set, otherwise the package executable. When `runtime` is omitted, use the bootloader’s default harness.
5. Register one call. When the caller is a workflow engine, the call is one step. When the caller is code, the call is the process that code starts. Publish `input` and `output` as Draft 2020-12 schemas. `output` is the success result. Present each `config` entry as a value the operator must supply. Inject the resolved values into the container as environment variables of the same name. Keep `secret` values in the caller’s secret store.
6. For each entry in `agents`, build that manifest as its own image and register it as its own call, run after the parent. Pass the parent output, or the `inputProperty` of that output, as the child input. Include the call only when `optional` names a boolean config whose value is true. The child manifest names the environment its own container receives.
7. Wire MCP servers from `config` on the server entry. For `stdio`, those names are variables in the server process. For `streamable-http`, those names are the credentials used to obtain an OAuth token. `oauth` true with no names means the bootloader supplies the client. The HTTP endpoint stays outside the image. The caller allows egress to that URL, and to the model provider.

At run time the caller starts the container with the payload and the injected environment. The harness sends `goals` when the manifest lists them, then `prompt`, then the input. It keeps tool results from this run. It stops when `output` validates, or when the model calls the tool marked `stop` and the result then validates. `policy.maxSteps`, when set, caps the loop inside the container. The caller’s wall-clock timeout is separate. When `tools` is non-empty or `providerTools` is set, the model must accept tool calls. When `model.images` is true, the model must accept images.

## What it may decide

These are bootloader settings. Authors omit them so the file can move from one site to another.

| Choice | Guidance in the manifest |
| --- | --- |
| Default harness and base image | Used when `runtime` is omitted. |
| Provider account for `model.id` | The file names the model. The bootloader maps it and holds the API key. |
| https or ssh for a git fetch | The pin names the forge, repository, and commit. |
| How `reasoning` maps onto a model | An integer from 0 to 100, or the model default when omitted. |
| How a `skill` name is found inside its pin | The file names the skill. The layout is the bootloader’s convention. |
| Caller | The same image can be a workflow step or a process started by code. An n8n node, a Windmill job, or a Temporal activity is one kind of step. |
| Wall-clock timeout, retries, and human approval | The caller already has these. An engine provides them. Code that starts the container owns them. The manifest does not. |
| Where secret values live | The container sees them as environment variables named in `config`. |

`policy.code` allows the model to run code it writes. Packages and MCP servers declared in the file are installed software and run either way. `policy.files` mounts a workspace for the harness and those tools.

## What it must not invent

The manifest does not describe a second scheduler inside the container. The parent image does not spawn children, park for a person, or decide whether to wait. Those policies belong to the caller, whether that is a workflow engine or the program that started the container. See [ADR-001](decisions/001-one-container-one-step.md).

A missing entrypoint is also not a default. A git `runtime` without `command`, or a package that publishes no executable, is an invalid manifest. Reject it rather than guessing a command. Two tools marked `stop` is invalid too. The file has to name one call that ends the loop.
