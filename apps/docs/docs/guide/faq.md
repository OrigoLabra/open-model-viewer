# FAQ

## Which IFC versions are supported?

IFC 2x3, IFC 4 and IFC 4.3.

## Which browsers work?

Current Chrome, Edge, Firefox and Safari on a computer. Large models need a computer with enough memory;
for models over a few hundred megabytes, use the [desktop app](./desktop).

## Why does a quantity differ from another program?

Quantities are read from the model's quantity sets (Qto_…) and converted to metres, m² and m³. Where a value is
computed (for example wall area of a room from perimeter × height), the table says so. If the model has no
quantities, Open Model Viewer does not compute them from the geometry.

## Is it free?

Yes, and open source under the [Mozilla Public License 2.0](https://mozilla.org/MPL/2.0/).

## Where do I report a bug?

On [GitHub Issues](https://github.com/OrigoLabra/open-model-viewer/issues), or by email to
[origolabra@proton.me](mailto:origolabra@proton.me). Please do not attach customer models: describe the problem or attach
a small model you made yourself.
