# Hooks

One package with the four hooks the full example already names:

- `compact` on `before_model`
- `redact-secrets` on `before_tool`
- `log-tool` on `after_tool`
- `check-output` on `before_return`

The runtime calls them. The bootloader installs the package when a manifest pins it.

Still open: the ecosystem, the package name, and the hook interface.
