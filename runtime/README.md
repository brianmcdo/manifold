# Runtime

Manifold's harness, the program the image starts. A manifest can pin a different harness. This is the one a reader can attach and run.

It sends the goals, then the prompt, then the input, offers the tools the manifest installed, runs the hooks, and returns when the result validates against `output`. The bootloader puts this program in the image when `runtime` is omitted.

Still open: the language, the executable name, and how the bootloader finds this folder on a local build.
