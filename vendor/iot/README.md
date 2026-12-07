# NASJ wearable simulator snapshot

This directory contains the connected simulator package from the IoT commit in
`SOURCE_COMMIT`. It contains the runtime source, package metadata and lockfile.

To refresh, export `simulator/src`, `simulator/package.json`,
`simulator/pnpm-lock.yaml`, `simulator/pnpm-workspace.yaml` and
`simulator/tsconfig.json` using `git archive` from a reviewed IoT revision.
Replace the entire simulator directory, update `SOURCE_COMMIT`, and regenerate
`SHA256SUMS` from inside this directory:

```sh
find simulator -type f -print0 | sort -z | xargs -0 sha256sum > SHA256SUMS
sha256sum --check --strict SHA256SUMS
```

Review the source diff against IoT and run connected browser E2E.
