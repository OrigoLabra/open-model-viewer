# Packaging templates

Templates for package managers. **Nothing here is published automatically**; fill in a released version by hand
(or later by a workflow) once a GitHub Release is published.

| Folder | For | Publish to |
|---|---|---|
| `homebrew/open-model-viewer.rb` | Homebrew cask (macOS) | `OrigoLabra/homebrew-tap` → `Casks/open-model-viewer.rb` |
| `winget/*.yaml` | winget (Windows) | PR to `microsoft/winget-pkgs` → `manifests/o/OrigoLabra/OpenModelViewer/<version>/` |

Placeholders: `{{VERSION}}` (without `v`), `{{RELEASE_DATE}}` (YYYY-MM-DD), and checksums from the release's
`SHA256SUMS.txt`: `{{SHA256_DMG}}` (the `_universal.dmg` line) and `{{SHA256_MSI}}` (the `_x64_en-US.msi` line). winget uses the
`.msi`, the primary Windows package (the NSIS `-setup.exe` stays on the release page for users without admin rights).

```bash
v=0.1.0
gh release download "v$v" -p SHA256SUMS.txt -R OrigoLabra/open-model-viewer
dmg=$(grep '_universal.dmg' SHA256SUMS.txt | cut -d' ' -f1)
msi=$(grep '_x64_en-US.msi' SHA256SUMS.txt | cut -d' ' -f1)
mkdir -p out && for f in homebrew/*.rb winget/*.yaml; do
  sed -e "s/{{VERSION}}/$v/g" -e "s/{{RELEASE_DATE}}/$(date +%F)/g" -e "s/{{SHA256_DMG}}/$dmg/g" \
      -e "s/{{SHA256_MSI}}/$msi/g" -e '/TEMPLATE, not published/d' "$f" > "out/$(basename "$f")"
done
```

Check before submitting: `brew audit --cask --new open-model-viewer` in the tap, and `winget validate out/` on Windows.

The tap install command for users will be:

```bash
brew install --cask origolabra/tap/open-model-viewer
```

Homebrew's main repository only accepts signed and notarised apps, which is why the cask goes to our own tap until
releases are signed. winget accepts unsigned installers, but SmartScreen still warns until Windows signing is on.
