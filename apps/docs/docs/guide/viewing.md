# Viewing a model

::: info Work in progress
This page grows with the web app. Button names follow the app's own labels.
:::

## Open a model

Drop an `.ifc` file on the window or choose **Open IFC**. Supported schemas: IFC 2x3, IFC 4, IFC 4.3.
The model appears while it is still being read. **Add model** opens more files next to it (for example the
architectural, HVAC and electrical models together); each open model has a chip in the top bar with a × that closes it.

There is no size limit. Above 300 MB of IFC (all open models together) the app warns that it may be slow and use a
lot of memory – with the total size and, where the system tells, the computer's memory – and you decide: open it,
or with other models open, open it **next to them** or **replace them**, or cancel. The limit is a setting:
**Settings → Large models → Warn above … MB**. The desktop app opens large models faster.

The language switches with **FI | EN** in the top bar. Until you choose, the browser's language decides. The status
bar and the table's total row show how many elements are visible in all open models.

## Navigate

- Rotate: drag. The view turns about the point of the model under the pointer; pressed on empty space, it turns about
  the view's current centre.
- Pan: right-drag or two fingers.
- Zoom: scroll or pinch. The scroll wheel zooms toward the point under the cursor, in steps that get smaller as you get
  closer, so it slows down at a surface and stops just in front of it instead of passing through. Over empty space it
  keeps moving forward.
- Fit the whole model or the selection to the view.

Hidden elements are ignored: you turn about and zoom toward what you see.

### View cube

The cube in the top right corner of the 3D view turns with the camera. Click a face (Top, Bottom, Front, Back, Left,
Right), an edge or a corner to look at the model from that side; the camera glides there and fits the visible elements
to the view. Front looks north, Top is a plan with north up. The face buttons can also be reached with the keyboard.

## Select and read properties

Click an element to select it; hold a modifier key to add to the selection. The properties panel shows the element's
attributes, type, material, classification, systems, property sets and quantities. Measures are shown in metres,
m² and m³ whatever the model's own units are.

## Spatial tree and visibility

The tree lists project → site → building → storey → elements. Hide or isolate a storey, a class or the selection.

## Next

- [Information takeoff](./takeoff)
