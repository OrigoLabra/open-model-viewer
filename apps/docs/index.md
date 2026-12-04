---
layout: home
hero:
  name: Open Model Viewer
  text: Open an IFC model. Turn it into tables.
  tagline: In your browser or on your desktop. The model never leaves your device.
  actions:
    - theme: brand
      text: Open in browser
      link: /app/
      target: _self
    - theme: alt
      text: Download desktop app
      link: https://github.com/OrigoLabra/open-model-viewer/releases/latest
    - theme: alt
      text: Documentation
      link: /docs/getting-started
features:
  - title: View
    details: Open IFC 2x3, 4 and 4.3 models, walk the spatial tree, select elements and read their properties. The desktop app opens models of over 1 GB.
    link: /docs/guide/viewing
  - title: Take off
    details: Tables of rooms and elements, columns from any property set, grouping with sums, export to Excel and CSV.
    link: /docs/guide/takeoff
  - title: Private
    details: No server, no accounts, no analytics. A static page that only connects to itself. Open source under MPL-2.0.
    link: /docs/guide/privacy
---

<!-- Screenshot and the demo video go here (docs/DOKUMENTAATIO.md, sections 9–10). -->

## Use it as a library

The viewer is built from small packages you can use in your own app:

```sh
npm install @open-model-viewer/core @open-model-viewer/engine-ifclite @open-model-viewer/takeoff
```

See [Libraries](/docs/libraries/).
