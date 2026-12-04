# Changesets

Every pull request that changes something a user or a library consumer notices adds one changeset:

```bash
pnpm changeset
```

Pick the packages, the bump (patch / minor / major) and write one line in English for the changelog.
For a change to the app (web or desktop), choose `@open-model-viewer/web`: web and desktop are one product and
always share the version. See [RELEASING.md](../RELEASING.md) and [docs/JULKAISUT.md](../docs/JULKAISUT.md).
