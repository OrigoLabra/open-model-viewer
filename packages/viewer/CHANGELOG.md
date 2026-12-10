# @open-model-viewer/viewer

## 0.2.1

### Patch Changes

- ce4ba5e: Two quick clicks of a tree row's eye or arrow, or a table group's arrow, no longer move the camera (a double click of the name still does). The transparency slider now also fades what is behind a see-through element, not only the background.

## 0.2.0

### Minor Changes

- Section cuts: `section`, `cutAbove(height)`.
- Measuring the distance between two points: `measure`.
- See-through elements: `setSeeThrough(ids, on)`, `setSeeThroughOpacity(opacity)`.
- Elements switched off rather than hidden, such as spaces: `setAside(ids, on, why?)`.
- Tools take the view's clicks: `setTool(tool)`. `keepInView(point)`.
- Dragging with the mouse wheel pressed pans, and the view stops when the mouse stops.
