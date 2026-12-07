# @open-model-viewer/engine-ifclite

## 0.2.0

### Minor Changes

- Every building element is read, also one the model places in no storey or building; a part nested in an element is in that element's storey.
- Reads layers, systems above systems and the file's header.
- Units: those a model defines (feet …) are converted, and every figure whose property or quantity states its own unit is in SI units. A figure without a unit is no longer taken as a length or an area.
