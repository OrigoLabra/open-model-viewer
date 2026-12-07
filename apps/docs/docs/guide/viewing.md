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
bar always tells how many elements are selected and how many are visible in all open models; the visible ones are also
in the table's total row.

## Navigate

- Rotate: drag. The view turns about the point of the model under the pointer; pressed on empty space, it turns about
  the view's current centre. The view stops when the mouse stops.
- Pan: drag with the mouse wheel (the middle button) or the right button pressed, or with two fingers.
- Zoom: scroll or pinch. The scroll wheel zooms toward the point under the cursor, in steps that get smaller as you get
  closer, so it slows down at a surface and stops just in front of it instead of passing through. Over empty space it
  keeps moving forward.
- Fit the whole model or the selection to the view.

Hidden, see-through and cut-away elements are ignored: you turn about and zoom toward what is solid.

### View cube

The cube in the top right corner of the 3D view turns with the camera. Click a face (Top, Bottom, Front, Back, Left,
Right), an edge or a corner to look at the model from that side; the camera glides there and fits the visible elements
to the view. Front looks north, Top is a plan with north up. The face buttons can also be reached with the keyboard.

## Select and read properties

Click an element to select it; in the 3D view Ctrl, Cmd or Shift + click adds to the selection or removes from it.

In the structure tree and the tables several rows are selected as in a file manager:

- Click: that row alone.
- Ctrl + click (Cmd on a Mac): adds the row, or removes it.
- Shift + click: every row from the one clicked before to this one, in the order shown. Ctrl + Shift adds them to the
  selection.

A group's row stands for all its elements. If a range ends in the middle of an open group, only the rows in the range
are selected.

A click on an element in the 3D view or the tree opens the properties panel at the right, unless the window is too
narrow for it. Esc clears the selection and closes the panel; if a tool is on, the first Esc leaves the tool. The model
stays where it is on the screen when the panel opens, or moves just enough for what you clicked to stay in view.

The icon at the right edge, or `]`, also opens and closes the panel. If you close it that way while something is
selected, clicks no longer open it until you open it yourself.

The properties panel shows the element's
attributes, type, material, classification, systems, layers, property sets and quantities. Figures are shown in SI units (m, m²,
m³, kg …) where the model [states their unit](./data-correctness.md#how-figures-are-calculated).

When nothing is selected, the panel shows who made each open model's file, with which application and when, and its IFC
version, as the file states them. What the file leaves empty is left out.

### The views of an element

When one element is selected, the panel shows its information in three views:

- **Info**: what the element is (name, class, type, GlobalId and the other attributes), where it is (model file, site,
  building, storey, space) and what it belongs to (material, classification, system, layers). What the model does not
  state is left out.
- **Quantities**: its quantity sets.
- **Properties**: its property sets.

A set of the element's type, system or parent group is marked so; the sets of its hosts are below its own. The view
stays when you select another element. A view the element has nothing for is dimmed.

**Search** looks in all the views at once, the hosts' sets too, and shows the sets and properties whose name or value has
the text. Values are searched as they are shown (`0.24`, or `0,24` in Finnish). The text stays when you select another
element; Esc, the cross or choosing a view clears it.

Click a set's name to open or close it. It stays that way for the next element that has a set of that name. The button
next to the search closes or opens all the sets of the view, for the elements you select later too: close all in
**Properties**, then open only the sets you need.

The view and the open and closed sets are remembered on your device.

To copy a value or a name, select it with the mouse and press Ctrl + C (Cmd + C on a Mac).

## Structure tree and visibility

The icon bar at the left edge is always there, its icons in the same order: the **Structure** panel (also with `[`), the
**Transparency** panel, the **Storeys** menu, the **Section** tool and the **Measure** tool. Pointing at an icon tells what it does.

The icons above the tree choose how it is grouped. Pointing at one tells its name. A grouping the open models have
nothing for is dimmed, and its icon tells why.

- **Location**: site → building → storey.
- **By storey**: storeys of the same name are one, over the models too.
- **By class and type**: one eye shows or hides a whole class, such as all the doors, and the spaces.
- **By material**: an element of several materials has a row in each; those without one are last.
- **By system type**: an element of several systems has a row in each; those without one are last.
- **By layer**: the model's layers; an element on several layers has a row in each; those on none are last.
- **By model**: each open file is a row, so one eye shows or hides a whole model.

By location and by storey, a storey's elevation is after its name. If storeys of the same name are at different
elevations, the row that stands for them all shows none.

The top row stands for everything in the tree: a click selects it all, and its eye shows or hides it all.

The eye of a row shows or hides that row. If the row is one of several selected, its eye shows or hides everything
selected.

### Search the tree

Type in the field above the tree: only the rows whose name, type or class matches stay, with the rows above them, in
whichever grouping is chosen. Esc in the field or its cross brings back the whole tree.

While you search, a row stands for what is shown under it: a click on a storey selects only the matches on it, and its
eye hides only them. A class, type, material, system or layer that matches comes whole. If more than 1,000 elements
match one by one, their groups stay folded, with the number of matches after the name.

### Spaces and show all

Spaces, the rooms' volumes, are off when the app starts, because they cover what is in the rooms. The eye of their row in
the tree by class and type shows and hides them.

**Show all** (Shift + H, or the button next to the number of hidden elements) is the way back to normal: everything hidden
is shown, all storeys too, and everything is solid and uncut. Spaces stay as they are.

### Transparency

The **Transparency** icon opens the same tree for making parts see-through, a roof or a wall for example, to see behind
them. The grouping, the search and the selection are the same as in the structure tree, but a row's button is another:

- a filled dot: solid. Click it to make the row see-through.
- a dashed ring: see-through. Click it to make the row solid again.
- a half dot: partly see-through. A click makes all of it so.

If the row is one of several selected, its button switches everything selected. The top row's button switches
everything: to leave only some parts solid, make everything see-through with it, then those rows solid.

The slider above the tree sets how see-through they are, all alike. It is remembered on your device.

What is selected, in the 3D view too, can be made see-through or solid with the button next to the number of selected
elements. A click, turning and zooming go through see-through parts to the solid ones; select a see-through part in the
tree or a table.

### The Storeys menu

The menu lists the storeys of the open models from the top down; storeys of the same name are one. A click shows that
storey alone, and the menu stays open for the next one. Ctrl + click (Cmd on a Mac) adds or removes a storey, Shift +
click shows a range. The storeys shown are marked, and **All storeys** brings the rest back.

Elements that are on no storey, such as the ground, have their own row at the end of the list, **(no storey)**. They are
shown when it is picked or when all storeys are. Elements you have hidden and spaces that are switched off stay out of
view when the storey changes.

## Section

The scissors icon cuts the model open. While the tool is on, a small bar at the bottom of the 3D view tells what to do
next.

- **Cut along a surface:** click it. What is in front of the surface goes away. Clicking another surface adds a cut.
- **Cut at a storey:** choose **At a storey** in the bar. Everything above 1.2 m from that storey's floor goes away.
- **Move a cut:** drag its arrow, or hold Ctrl (or Cmd on a Mac) and turn the wheel: up pushes it away from you. The wheel
  moves the cut you used last, whose arrow is the bright one.
- **Flip** takes away the other side instead, **Remove** removes the cut you used last and **Remove all** every cut.

Esc, the × in the bar or the icon leaves the tool and keeps the cuts: the icon stays lit, and you select and turn the
model as usual. What is cut away cannot be clicked; a click goes to what is behind it. Click the icon again to go on
cutting. Show all (Shift + H) removes the cuts too.

Solid elements are filled where they are cut. In a large model the filling appears when you stop moving the cut.
Transparent and see-through elements, and surfaces that do not close, such as the ground, are not filled.

A cut changes only what you see: the tables, their sums and the number of visible elements stay the same.

## Measure

The ruler icon measures the distance between two points. Click the first point, then the second: the bar at the bottom of
the 3D view shows the straight distance and the horizontal and vertical distances, in metres to the millimetre.

Before you click, a mark shows what the point will be on: a **square** on a corner, a **ring** on an edge, a **small dot**
on a surface. Point near a corner or an edge to catch it. Hidden, see-through and cut-away parts are not measured; the
edges of a section's cut are.

The next click starts a new measurement. **Remove** removes the points. Esc, the × or the icon leaves the tool, and the
measurement goes away.

Large models opened by the desktop app's own engine keep their geometry to about a millimetre, so a distance in them may
be a millimetre off.

## Next

- [Information takeoff](./takeoff)
