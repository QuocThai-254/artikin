# Artikin user guide

This guide covers everything you can do in Artikin, the 3D artist mannequin in your browser:
posing, camera, lights, locks, presets, export, workspaces and your account. Each task below
stands on its own, so you can jump straight to the one you need.

Shortcuts are written like `Ctrl` + `Z`. On a Mac, press `⌘` wherever this guide says `Ctrl`.
"Left" and "right" on a figure always mean the figure's own left and right.

## Getting started

### What Artikin is for

<!-- keywords: about, what is artikin, purpose, mannequin, manikin, drawing reference, pose reference -->

**Artikin** is a free 3D artist mannequin for drawing practice. Open it with **Open editor** on
the home page. In the editor you can:

- pose one or more figures joint by joint, down to every finger, within a natural range of motion;
- light them with up to four dimmable bulbs that cast real shadows;
- lock the pose, the lights and the view, so nothing moves by accident while you draw;
- orbit all the way around the figures and zoom in on any detail;
- export the view as a PNG image.

The figures are generic and original: a classic wooden mannequin, realistic adult bodies, and
anime-style age and build presets with a cel-shaded toon material. You can also show your own VRM
or GLB model on a figure; the file stays on your device.

### Guest or account

<!-- keywords: guest, without account, no sign up, register, free account, difference, what do I get -->

**Open editor** on the home page starts the editor as a guest, with no account. A guest scene is
kept as a draft in this browser and saved automatically, but it isn't available in other browsers
or on other devices.

**Sign up free** on the home page creates a free account. With an account you can:

- keep up to 5 workspaces, each one a whole scene with its figures, poses, lights and camera, saved
  automatically and available on any device;
- save up to 50 figure presets in **My presets** and reuse them in any workspace.

You can move a guest scene into your account at any time with **Save to cloud** in the toolbar.

### Make your first pose

<!-- keywords: quick start, tutorial, first steps, how to start, beginner, getting started -->

**Rotate joints** is the active tool when the editor opens. A first pose in a minute:

1. Click a body part, for example a forearm. Colored rings appear at its joint.
2. Drag a ring to bend or twist the joint. It stops at the joint's natural limit.
3. Press `G` for **Drag hands & feet** and pull a hand or a foot; the whole limb follows.
4. Click the light bulb and drag it to move the light, then change its **Intensity** in the
   Properties panel on the right.
5. Left-drag on empty space to orbit to your angle, then press `L` to lock the pose, lights and
   view.
6. Choose **Export** in the toolbar to download a PNG.

Press `Ctrl` + `Z` to undo any step. For a quicker start, open **Presets** at the bottom of the
Properties panel and pick a pose.

## Editor layout

### Toolbar

<!-- keywords: top bar, buttons, header, menu bar -->

**Toolbar** is the bar across the top of the editor. From left to right it holds:

- the Artikin logo (**Artikin home**), which goes back to the home page;
- as a guest, **Guest draft** with the draft's save state; in a workspace, **All workspaces** (back
  to the dashboard), the workspace name, the save status and **Save now**;
- the tools **Rotate joints** (`R`), **Drag hands & feet** (`G`) and **Move figure** (`M`);
- **Undo** and **Redo**;
- **Lock** and the **Lock options** arrow next to it;
- on the right: **Add figure**, **Add light**, **Save to cloud** (guest only), **Export** and
  **Keyboard shortcuts** (`?`);
- **Assistant** (sparkles icon, after **Add light**), when the site has the AI assistant set up —
  see "Open the assistant".

Hover over a button to see its name and shortcut. When anything is locked, the lock button turns
amber, and on wide screens a badge next to it says what is locked. On smaller screens some buttons
move into the **More actions** menu.

### Scene panel

<!-- keywords: outliner, left panel, list of figures, list of lights, layers -->

**Scene panel** is the panel on the left of the editor. It lists what is in the scene:

- **Figures**, with a count such as 2/8, one row per figure;
- **Lights**, with a count such as 1/4, one row per light;
- **Models**, with a count such as 1/8, one row per static model (only once the scene has one; see
  "Import a static model");
- the **Scene settings** button below the lists, which shows the floor, background, camera and
  display settings in the Properties panel.

Click a name to select it, or double-click it to rename it in place. Each row also has a hide
button (**Hide** / **Show** followed by the name), a lock button on figure and model rows (**Lock**
/ **Unlock** followed by the name) and a menu, **More actions for** followed by the name, with
**Rename**, **Duplicate** (figures and models) and **Delete**.

When the window is narrower than 1024 px, the Scene panel becomes a drawer: open it with the
**Scene panel** button in the toolbar.

### 3D viewport

<!-- keywords: canvas, 3d view, main area, scene view -->

**3D viewport** is the large area in the middle of the editor, where you pose and light the
figures. Click a body part to select it, drag rings and handles to pose, and drag on empty space
to move the camera.

The **Camera views** buttons sit in the top-right corner of the viewport: **Front**, **Back**,
**Left**, **Right**, **Top**, **¾ L**, **¾ R**, **Frame selection** and **Turntable**. While the
view is locked, a **View locked** badge shows in the viewport and these buttons don't move the
camera.

While the editor loads, the viewport says "Loading the 3D viewport…". If your browser can't show
3D graphics, it says "3D view unavailable" instead (see "3D view unavailable" under
Troubleshooting).

### Properties panel

<!-- keywords: right panel, inspector, settings panel, sidebar -->

**Properties panel** is the panel on the right of the editor. From top to bottom it shows:

- **Figure** (only when the scene has more than one figure) and **Joint**: two lists for choosing
  what to edit without the mouse;
- the settings of what is selected: a joint's sliders, a figure's body and placement, a light, a
  static model, or the scene settings when nothing is selected;
- **Presets**, always at the bottom, with the **Pose**, **Hands**, **Body** and **Mine** tabs.

When the window is narrower than 1024 px, the Properties panel becomes a drawer: open it with the
**Properties panel** button in the toolbar.

### Status bar

<!-- keywords: bottom bar, footer, hint, angles readout -->

**Status bar** is the thin bar along the bottom of the editor. It shows:

- what is selected, for example "Figure 1 · Left forearm (elbow)", or "Nothing selected";
- the selected joint's angles;
- "Pose locked" when the selected figure or static model can't be edited;
- a hint for the current tool, for example "Click a body part, then drag a colored ring · sliders
  on the right for precise values";
- what is locked, for example "Locked" or "View locked", with a hint such as "Locked · pose, lights
  and view are fixed — press L to unlock".

The hint is hidden on narrow screens.

### Small screens and the More menu

<!-- keywords: phone, mobile, tablet, narrow window, drawer, three dots, ellipsis, responsive -->

**More actions** is the "…" button at the right end of the toolbar. It appears when the window is
narrower than 768 px. The layout adapts to the window width:

- below 1024 px: the Scene and Properties panels become drawers, opened with the **Scene panel**
  and **Properties panel** toolbar buttons, and the workspace name is hidden;
- below 768 px: **Add figure…**, **Add light** and **Keyboard shortcuts** move into **More
  actions**;
- below 768 px, **Assistant** is in **More actions** as well (when the site has the assistant);
- below 640 px: the three tools become one tool menu (its button is named **Tool:** followed by the
  current tool), and **More actions** also holds the lock options **Pose (all figures)**,
  **Lights** and **View (camera angle)**, plus **Export image…**;
- below 340 px: **Redo** moves into **More actions**.

Posing works best with a mouse on a desktop or laptop. Tablets work too, and phones are best for
viewing.

## Camera and views

### Orbit, pan and zoom

<!-- keywords: rotate camera, rotate view, turn around, spin, move camera, zoom in, zoom out, trackpad, touch, pinch, navigate, 360 -->

**3D viewport**: start camera moves on empty space.

| Device | Orbit | Pan | Zoom |
|---|---|---|---|
| Mouse | Left-drag | Right-drag, or `Shift` + left-drag | Wheel, or middle-drag |
| Trackpad | Click and drag | `Shift` + click and drag | Two-finger scroll or pinch |
| Touch screen | One-finger drag | Two-finger drag | Pinch |

The camera circles the figures without limits but never flips over the top or the bottom.
Dragging a ring, a handle, a bulb or (with **Move figure**) a figure moves that object instead of
the camera.

If the camera doesn't move at all, the view is probably locked: press `V` to unlock it. The camera
isn't part of undo; it is saved with the scene instead.

### View presets

<!-- keywords: front view, side view, top view, back view, three quarter, camera angle, snap view, 1 2 3 4 5 -->

**Camera views** buttons, in the top-right corner of the 3D viewport, move the camera to a
standard angle and frame the figures whole:

- **Front** (`1`), **Back** (`2`), **Left** (`3`), **Right** (`4`) and **Top** (`5`);
- **¾ L** and **¾ R**, the three-quarter views, which have no key.

The camera glides to the new angle, or jumps straight there if your system asks for reduced
motion. View presets don't work while the view is locked; you see "View locked — press V to unlock
the camera" instead.

### Frame selection

<!-- keywords: focus, zoom to fit, center on figure, find my figure, lost the figure -->

**Frame selection** (`F`, or the button in **Camera views**) moves and zooms the camera to fit what
is selected: a joint, a whole figure or a bulb. With nothing selected, it frames every visible
figure.

Use it when you have lost your figure after zooming or panning too far. It doesn't work while the
view is locked.

### Turntable

<!-- keywords: auto rotate, spin around, rotate automatically, 360 view, orbit automatically -->

**Turntable** (`T`, the button in **Camera views**, or **Turntable (T)** in Scene settings →
**Camera**) slowly orbits the camera around the figures, so you can study the pose and the shadows
from every side. Press `T` again to stop it.

At 1× it makes one full turn every 30 seconds. Set **Turntable speed** in Scene settings →
**Camera**, from 0.2× to 4×.

Locking the view stops the turntable, and it can't start while the view is locked. The turntable
itself isn't saved with the scene, only the camera angle it stops at.

### Focal length

<!-- keywords: lens, field of view, fov, perspective, wide angle, telephoto, distortion, mm -->

**Focal length** is in Scene settings → **Camera** (click **Scene settings** in the Scene panel,
or click empty space to clear the selection). It sets the camera lens from 18 mm (**Wide**) to
200 mm (**Tele**); new scenes start at 50 mm.

Short lenses exaggerate perspective, which suits dramatic foreshortening. Long lenses flatten it,
closer to how a figure looks from far away.

The focal length is saved with the scene. It can't change while the view is locked.

### Automatic framing

<!-- keywords: auto fit, camera too close, figure cut off, default camera, resize window -->

**Automatic framing** happens on its own in a scene whose camera you haven't moved yet: the default
view fits every visible figure from head to toe, plus the bulbs, for your window size and lens. It
refits when you resize the window or change the focal length.

As soon as you orbit, pan, zoom or pick a view, Artikin keeps your camera exactly where you put it
and saves it with the scene.

### Keep the camera still with the view lock

<!-- keywords: freeze camera, lock camera, lock view, camera angle locked, stop camera moving -->

**View (camera angle)**, in the **Lock options** menu next to the toolbar's lock button, or the `V`
key, locks the view. While it is on, orbit, pan and zoom do nothing (mouse, wheel and touch), and
view presets, **Frame selection**, **Focal length** and the turntable are refused with "View
locked — press V to unlock the camera".

The exact angle survives window resizes and reloads, and is saved with the scene. Posing and
lights stay editable unless you lock them too. Press `V` again to unlock. See "What the view lock
blocks" for details.

## Selecting

### Select a body part in the viewport

<!-- keywords: click joint, pick bone, choose body part, select arm, select finger -->

**3D viewport**: click a body part to select the joint that moves it. For example, clicking a
forearm selects the elbow ("Left forearm (elbow)"), a hand selects the wrist, and a finger segment
selects that finger joint. The selected part is highlighted, and the Properties panel shows its
sliders.

Clicking the hips selects the whole figure. With the **Move figure** tool, clicking any body part
selects the whole figure.

Clicking a figure whose pose is locked shows "Pose locked — unlock to edit" instead.

### Choose a joint from the list

<!-- keywords: joint picker, bone list, keyboard selection, dropdown, select without mouse, accessibility -->

**Joint** is the list at the top of the Properties panel. Open it ("Choose a joint…") to select
any joint without clicking in the viewport. The joints are grouped as **Torso & head**, **Left
arm**, **Right arm**, **Left hand**, **Right hand**, **Left leg** and **Right leg**.
"Hips (whole figure)" selects the figure itself.

When the scene has more than one figure, the **Figure** list above it chooses which figure the
joints belong to. Both lists work with the keyboard, so you can pose a figure with the sliders
alone.

### Select figures and lights in the Scene panel

<!-- keywords: outliner selection, select light, select figure by name, choose figure -->

**Scene panel**, on the left: click a figure's or a light's name to select it. Selecting a figure
shows its body, material and placement in the Properties panel; selecting a light shows its
brightness, color and shadow settings.

This also works for locked figures and lights, so you can read their settings; editing them waits
until you unlock.

### Clear the selection

<!-- keywords: deselect, unselect, escape, nothing selected -->

**Esc** (`Esc` key) clears the selection. You can also click empty space in the 3D viewport, or
click **Scene settings** in the Scene panel. With nothing selected, the Properties panel shows the
scene settings, and the status bar says "Nothing selected".

If a dialog is open, `Esc` closes the dialog first. During a drag, `Esc` cancels the drag (see
"Cancel a drag").

## Posing

### Choose a tool

<!-- keywords: tools, fk, ik, modes, switch tool, rotate tool, drag tool, move tool -->

**Rotate joints**, **Drag hands & feet** and **Move figure** are the three tool buttons in the
toolbar (on phones, the **Tool:** menu):

- **Rotate joints** (`R`): rotate one joint at a time with colored rings (forward kinematics, FK).
- **Drag hands & feet** (`G`): pull a hand, a foot, the head or the hips, and the limb follows
  (inverse kinematics, IK).
- **Move figure** (`M`): slide a figure across the floor, lift it or turn it.

The status bar shows a short hint for the current tool. Sliders in the Properties panel work with
every tool.

### Rotate a joint with the rings

<!-- keywords: fk, gizmo, rings, bend joint, twist, rotate arm, colors, red green blue, range of motion, limit, snap -->

**Rotate joints** (`R`, in the toolbar): click a body part, then drag one of the colored rings that
appear at its joint. Only the directions that joint can really move get a ring; a knee, for
example, has a single ring.

- Red ring: the main bend, such as bending the elbow or nodding the head (flexion and extension).
- Green ring: twisting along the bone, such as turning the head or the forearm.
- Blue ring: sideways movement, such as raising the arm out to the side or tilting the head.

Hovering over or dragging a ring shows the joint's allowed range as a translucent wedge, and the
motion stops smoothly at the limit. A label shows the angle while you drag.

While dragging, hold `Shift` for fine control (a quarter of the speed) or `Ctrl` to snap to 5°
steps. One drag is one undo step. The rings are hidden while the figure's pose is locked.

### Drag hands, feet, head and hips

<!-- keywords: ik, inverse kinematics, handles, pull hand, drag foot, move limb, look at, plant feet -->

**Drag hands & feet** (`G`, in the toolbar) shows handles on the hands, feet, head and hips of
every figure you can edit; you don't need to select anything first.

- Pull a hand or foot handle: the arm or leg bends to follow it, within the joints' limits.
- Pull the head handle: the head turns to look toward it.
- Pull the hips handle: the body moves while the feet stay planted.

Handles move in the plane facing the camera. To move a hand toward or away from you, orbit to a
side view first. One drag is one undo step. The handles are hidden on figures whose pose is
locked.

### Move and turn a figure

<!-- keywords: move figure, position, slide, lift, raise, lower, rotate figure, turn figure, heading, face direction -->

**Move figure** (`M`, in the toolbar): drag a figure to slide it across the floor. Hold `Shift`
when you start the drag to lift or lower it instead.

With a figure (or one of its joints) selected, a ring lies on the floor around its feet: drag the
ring to turn the figure. Hold `Ctrl` while turning to snap to 15° steps. A figure that shows your own
model also gets a scale handle above its head (see "Resize a model in the viewport").

For exact numbers, use **Placement** in the figure's properties (see "Place a figure precisely").
**Drop to floor** puts a lifted figure back on the floor. One drag is one undo step.

### Set exact angles with the sliders

<!-- keywords: sliders, numbers, precise angle, type angle, degrees, keyboard posing, flexion, abduction -->

**Joint** settings appear in the Properties panel when a joint is selected. Each slider is named
after the anatomical movement, for example "Flexion / Hyperextension" and "Pronation / Supination"
for the elbow, and shows the limits at its ends. Slider colors match the rings.

- Drag a slider; one drag is one undo step.
- Or focus it and press the arrow keys (`Shift` + an arrow key, `Page Up` or `Page Down` for
  steps of 10°; `Home` and `End` for the limits).
- Or type a number in the box next to it and press `Enter`; `Esc` restores the previous value.

Values outside the joint's range are clamped to the nearest limit. A "Locked" tag and disabled
sliders mean the figure's pose is locked.

### Reset a joint, limb or hand

<!-- keywords: reset, undo pose, straighten, zero, clear rotation, reset fingers -->

**Reset joint**, **Reset limb** and **Reset hand** are buttons below the joint's sliders in the
Properties panel:

- **Reset joint** puts the selected joint back to 0°.
- **Reset limb** resets every joint of the selected joint's limb on the same side, for example the
  whole left arm. For a torso or head joint, it resets the torso and head.
- **Reset hand** straightens that side's fingers; for a torso or head joint, both hands.

Each reset is one undo step.

### Mirror, swap and reset the whole pose

<!-- keywords: mirror pose, symmetric, copy left to right, flip, swap sides, neutral pose, relaxed stand, reset pose -->

**Whole pose** is a group of buttons in the Properties panel, both under a joint's sliders and in
a figure's properties:

- **Relaxed stand**: the relaxed standing pose that new figures start with.
- **Neutral**: every joint at 0°, the straight pose of a new scene.
- **Mirror L → R**: copies the left side's pose onto the right side.
- **Mirror R → L**: copies the right side's pose onto the left side.
- **Swap sides (flip pose)**: swaps the left and right sides and mirrors the figure's turn, so the
  whole pose becomes its mirror image.

Each button is one undo step. They are disabled while the figure's pose is locked.

### Drop a figure to the floor

<!-- keywords: floating, feet on ground, grounded, stand on floor, sink into floor -->

**Drop to floor** is under **Placement** in a figure's properties. It moves the figure up or down
so that its lowest point touches the floor, in whatever pose it is.

Pose presets put the figure on the floor automatically (except jump poses, which stay in the air),
and body or proportion changes keep it where it stands. Use **Drop to floor** after lifting a
figure with **Move figure** + `Shift`, or after typing a height.

### Cancel a drag

<!-- keywords: cancel, abort, escape during drag, wrong move, mistake -->

**Esc** (the `Esc` key) cancels the drag you are making right now: the joint, figure, size or bulb goes
back to where it was when you started. Press `Esc` before you let go, then release the mouse button
without moving it further.

After a drag has ended, press `Ctrl` + `Z` to undo it instead.

## Figures

### Add a figure

<!-- keywords: new figure, second figure, add mannequin, add person, add character, multiple figures -->

**Add figure** is in the toolbar (on narrow screens, **More actions** → **Add figure…**). The
dialog says "Choose a body type. The new figure appears beside the others in a relaxed stance."

- Pick one of the nine body presets; each shows its height, how many heads tall it is, and its
  build.
- Or pick one of **My presets** to add a figure with your saved body and pose (signed-in users).
- Or choose **Import your own model…** or **Saved models** to add a figure that shows your own
  VRM or GLB model.

The new figure stands beside the others and is selected. It is named "Figure 2", "Figure 3" and so
on, or after your preset when you add it from **My presets**. A scene holds up to 8 figures; at
the limit the dialog says, for example, "8 / 8 figures — delete one to add another."

### Rename, duplicate or delete a figure

<!-- keywords: rename figure, copy figure, clone, duplicate, remove figure, delete figure -->

**More actions for** followed by the figure's name is the menu at the end of its row in the Scene
panel:

- **Rename**: type a new name (up to 40 characters) and press `Enter`; `Esc` cancels. You can also
  double-click the name, or edit **Name** in the figure's properties.
- **Duplicate**: adds a copy beside it with the same pose, body, material and model, named with
  " copy" at the end. Shortcut: `Ctrl` + `D` while the figure or one of its joints is selected.
- **Delete**: removes the figure. Shortcut: `Delete` or `Backspace` while it is selected.

Each of these is one undo step. A figure whose pose is locked can't be deleted until you unlock
it.

### Hide or lock one figure

<!-- keywords: hide figure, show figure, invisible, eye icon, lock single figure, freeze one figure -->

**Hide** and **Lock** are buttons on each figure's row in the Scene panel (they read, for example,
"Hide Figure 1" and "Lock Figure 1"):

- **Hide** removes the figure from the viewport and from exports; its name is crossed out. Click
  **Show** to bring it back. Hiding is an undo step.
- **Lock** fixes that one figure's pose, shape and position, while the other figures stay
  editable. Click **Unlock** to edit it again. Locking isn't an undo step.

To lock every figure at once, use the pose lock (see "Lock pose, lights or view separately").

### Body presets and faces

<!-- keywords: body type, character type, anime, realistic, child, teen, man, woman, wooden, face, age, heads tall -->

**Body preset** is in the figure's properties, and the same bodies are on the **Body** tab of
Presets. Changing the body keeps the pose and the place on the floor, resets your proportion
changes and switches to the body's own material. Each body has its own sculpted face, with no
hair, clothes or gear.

| Body preset | Height | Material | Build |
|---|---|---|---|
| Classic Wooden | 1.75 m, 7.5 heads | Wood | Neutral artist's manikin, carved face, ball joints |
| Realistic Man | 1.78 m, 7.5 heads | Clay | Average adult male |
| Realistic Woman | 1.65 m, 7.5 heads | Clay | Average adult female |
| Anime Child (~10 y) | 1.40 m, 5.5 heads | Toon | Slim child, large head |
| Anime Teen Boy (~15 y) | 1.68 m, 6.5 heads | Toon | Slim teenager, narrow shoulders |
| Anime Young Man (~19 y) | 1.83 m, 7.5 heads | Toon | Athletic, long legs, broad shoulders |
| Anime Compact Adult | 1.60 m, 7.0 heads | Toon | Short, lean and very muscular man |
| Anime Teen Girl (~15 y) | 1.58 m, 6.5 heads | Toon | Slim teenager, slender neck |
| Anime Young Woman (~20 y) | 1.68 m, 7.5 heads | Toon | Long legs, narrow waist, long neck |

All bodies are generic; none is based on an existing character.

### Change proportions

<!-- keywords: proportions, height, head size, heads tall, shoulder width, muscles, thin, fat, legs longer, body shape -->

**Proportions** is a group of sliders in the figure's properties: **Height**, **Head size** (shown
as heads tall), **Neck length**, **Shoulder width**, **Chest size**, **Waist**, **Hip width**,
**Arm length**, **Leg length**, **Limb thickness**, **Muscularity**, **Hand size** and **Foot
size**.

The figure keeps its pose and stays on the floor while you change them. **Preset values** puts
all of them back to the body preset's values. One slider drag is one undo step.

The proportions are hidden while the figure shows an imported model, and they can't change while
its pose is locked.

### Materials and tint

<!-- keywords: material, color, colour, skin color, wood, clay, toon, cel shading, manga look, plaster, tint -->

**Material** is in the figure's properties: choose **Wood**, **Clay**, **Toon** or **Plaster**.
**Toon** gives cel-shaded light and shadow bands for a manga look; the others shade smoothly.

**Tint** sets the figure's color. A custom tint stays when you switch material; otherwise the tint
follows each material's default color. Changing the body preset applies that body's own material.

Material and tint changes are undo steps. They stay available while the pose is locked. The
Material section is hidden while the figure shows an imported model.

### Place a figure precisely

<!-- keywords: coordinates, position numbers, x y z, turn angle, rotation degrees, exact placement -->

**Placement** is in the figure's properties:

- **X** and **Z** (meters) move the figure across the floor;
- **Y** (meters) moves it up or down;
- **Turn** (degrees) sets which way it faces.

Type a value and press `Enter`, or move to another field; `Esc` restores the previous value.
**Drop to floor** puts the figure's lowest point on the floor. These fields are disabled while the
figure's pose is locked.

### Import your own VRM or GLB model

<!-- keywords: import model, upload model, custom model, own character, vrm, glb, gltf, 3d file, avatar -->

**Use your own model…** is under **Body model** in the figure's properties. In the **Add figure**
dialog, **Import your own model…** adds a new figure for it.

The **Import your own model** dialog accepts a VRM (1.0 or 0.x) or a GLB with a humanoid skeleton,
up to 200 MB. The model follows the figure's pose, presets and lights. Files over 50 MB show a note:
they take longer to import and can need up to ten times their size in memory, so they may fail on
phones and tablets.

1. Drop a .vrm or .glb file on the dialog, or click **Choose file…**.
2. Tick "I own this model or have permission to use it." Signed in, **Keep a private copy in my
   account** is also offered (see "Open your models on other devices"); for guests the box adds "It
   stays on this device and is never uploaded."
3. Click **Import**. The dialog shows each step, from "Reading the file" to "Saving on this
   device".

When it's done you see "“name” is ready — it stays on this device.", or "a private copy is
uploading to your account" when you kept the copy ticked. If the model has no finger bones, hand
poses won't show on it.

The file is stored in this browser on this device; the scene keeps just its name. Common
errors: a text .gltf, other 3D formats, files that refer to external textures, compressed meshes
or textures, and GLB files without a humanoid skeleton Artikin can read (see "Which GLB skeletons
work"). The error message says what is wrong, and most say how to re-export the file.

### Open your models on other devices

<!-- keywords: other device, another device, phone and laptop, sync model, account copy, private copy, keep in my account, cloud, upload model, download model, model not on this device -->

**Keep a private copy in my account** in the import dialog uploads the file to your account, so the
model opens wherever you sign in. Only you can access the copy. It is offered when you're signed in,
is ticked by default, and this device remembers your choice. The dialog shows the upload size, or
why your account can't keep the file.

- The upload runs after the import. **Body model** shows its progress; if it fails, the model still
  works here and **Retry upload** tries again.
- A model you imported earlier is kept only when you ask: **Keep in my account** under **Body
  model**, or in **Saved models**.
- On another device, open the workspace signed in to the same account. The model downloads by
  itself (**Body model** shows the progress and **Cancel**), is checked against the original file,
  and is kept on that device too. If the download stops or fails, **Download** or **Try again**
  starts it again.
- **Saved models** shows how much of your account you use, for example "2 of 5 models · 120 MB of
  400 MB". **Delete from my account** removes the copy after you confirm; your other devices then
  show the mannequin unless they have the file. A model deleted within about an hour of being saved
  still counts toward these limits for a while; the message tells you how long.

Artikin never uploads a picture of your model, so workspace thumbnails aren't updated while a scene
shows one.

### Which GLB skeletons work

<!-- keywords: unsupported rig, skeleton, bones, bone names, rig, rename bones, no skeleton, can't be posed, missing bones, couldn't find a humanoid skeleton, frozen pose, japanese bone names -->

**Import your own model** needs a humanoid skeleton. A VRM file says which bone is which. In a GLB,
Artikin reads the bone names and recognises the naming styles that 3D tools and game engines
commonly use, for example:

- `Hips`, `Spine1`, `LeftArm`, `LeftForeArm`, `LeftUpLeg`, `LeftLeg`
- `pelvis`, `spine_01`, `upperarm_l`, `lowerarm_l`, `thigh_l`, `calf_l`
- `Bip001 Pelvis`, `Bip001 L UpperArm`, `Bip001 L Thigh`
- `DEF-spine.001`, `DEF-upper_arm.L`, `DEF-thigh.L`
- `J_Bip_L_UpperArm`, `CC_Base_L_Upperarm`, `lShldrBend`, `lThighBend`
- Japanese names such as `下半身`, `上半身`, `左腕`, `左ひじ`, `左足`, `左ひざ`
- `UpperArm`, `Forearm`, `Thigh`, `Shin` or `Foot` with `Left`/`Right`, `L_`/`R_`, `_l`/`_r` or
  `.L`/`.R`

Numbers that exporters add to names (`Hips_01`, `Hips.001`) are ignored, and twist, IK and control
bones are skipped. The skeleton needs the hips, spine, head, both arms with their hands and both legs
with their feet; fingers, toes, neck and shoulders are optional.

When a model can't be posed, the dialog says why:

- "This model has no skeleton": the file is only a mesh, for example a model frozen in one pose.
  Add a humanoid rig to it in a 3D modelling tool, or use a VRM.
- "Artikin couldn't find a humanoid skeleton" or "Artikin recognised only … of the 15 humanoid
  bones": the file has bones, but not with names Artikin knows. The message quotes some of the
  file's bone names and lists what is missing. Rename the bones in a 3D modelling tool to common
  humanoid names (Hips, Spine, Head, LeftArm, LeftForeArm, LeftHand, LeftUpLeg, LeftLeg, LeftFoot),
  or export a VRM with a humanoid bone mapping.

Either way, **Import as a static model** still adds the file as it is (see "Import a static
model").

### Import a static model

<!-- keywords: static model, prop, object, statue, frozen pose, model without skeleton, can't be posed, unsupported rig, import as a static model, place model, scale model, turn model, model height -->

**Import as a static model** appears in the import dialog when a file can't be posed: it has no
skeleton, or Artikin doesn't recognise its bones. You can also start from **Add figure** →
**Import a static model…**. A static model keeps the pose it has in the file: you can place, turn
and scale it, light it and lock it, but not pose it. Any GLB or VRM up to 200 MB works.

It appears on the floor next to your figures, selected, and is listed under **Models** in the Scene
panel (up to 8 per scene). Its properties have:

- **Size**: the slider and the **Height** field (**Size** for flat models) scale it evenly, in
  meters, up to 60 m;
- **Placement**: **X**, **Y** and **Z** in meters, and **Drop to floor**, which puts its lowest point
  on the floor;
- **Rotation**: **Turn**, **Tilt** and **Roll**, in degrees;
- **Hide**, **Lock**, **Duplicate** and **Delete**; **Replace…** shows another file in its place, at
  the same height.

With **Move figure** (`M`), drag the model to slide it on the floor, hold `Shift` to raise or lower
it, drag the orange ring on the floor to turn it (`Ctrl` snaps to 15°), and drag the diamond above
it to resize it (see "Resize a model in the viewport"). A click selects it with any tool.

The file is kept like any imported model: in this browser and, with the copy ticked, in your
account. **Saved models** offers **Add** to place it again. Where the file is missing, a box with the
model's name shows where it stands, and **Re-import the file…** in its properties brings it back.
Presets, mirroring and the assistant work on figures only.

### Switch, replace or remove an imported model

<!-- keywords: change model, back to mannequin, remove model, saved models, delete model, replace model -->

**Body model** is a section in the figure's properties.

- With the mannequin shown: **Use your own model…** imports a file for this figure, and **Saved
  models** lists your models: the ones in this browser and, signed in, the ones in your account,
  each marked **This device** or **My account**. In that list, **Use** shows a model on the figure
  (downloading it first if needed), and the icons download it to this device, keep it in your
  account, remove it from this device or delete it from your account, after you confirm. The
  shapes icon next to **Use** — **Add** for files imported as static models — places it as a static
  model.
- With a model shown: **Replace…** imports a different file for this figure, and **Use mannequin**
  goes back to the Artikin mannequin, keeping the pose.

A model keeps its own materials and proportions, so **Body preset**, **Material** and
**Proportions** are hidden while it is shown, and body presets apply to the mannequin only. Poses,
presets, handles and lights work as usual. The **Body model** buttons are disabled while the
figure's pose is locked.

### Resize an imported model

<!-- keywords: resize model, scale model, model size, model height, bigger, smaller, giant, tall, tiny, enlarge, shrink, keep proportions, reset to file height -->

**Height** is under **Body model** in the properties of a figure that shows your own model. Drag the
slider or type a height in meters: the whole model scales evenly, from 0.3 m to 60 m, so its
proportions and its pose stay the same and its feet stay on the floor. The slider moves in bigger
steps at large sizes, so small and very tall figures are both easy to reach. **Reset to file
height** goes back to the height the model has in its file; its tooltip shows that height. You can
also drag the model bigger in the 3D viewport (see "Resize a model in the viewport").

Each change is one undo step, and so is a whole drag of the slider or the handle. The height is saved with the
scene: **Replace…** and **Duplicate** keep it, **Use mannequin** goes back to the mannequin's own
height, and your own presets don't store it. On a device without the model's file, the mannequin
standing in is drawn at the same height.

**Height** is disabled while the figure's pose is locked. The wooden mannequin's height is set with
**Proportions** → **Height** instead, and static models with their **Size** slider (up to 60 m).

### Resize a model in the viewport

<!-- keywords: scale handle, drag to resize, diamond handle, resize in viewport, drag model bigger, enlarge by dragging, giant figure, titan -->

**Move figure** (`M`) shows an orange diamond handle above the head of a selected figure that shows
your own model. Drag it up to make the model bigger and down to make it smaller; the height shows
next to the pointer. The start of the drag follows the pointer, then the size grows faster, so a
giant takes one or two drags (press `F` to frame the figure again in between). Hold `Shift` for fine
steps or `Ctrl` for round sizes such as 1.8 m or 12 m.

The whole model scales evenly with its feet on the floor, between 0.3 m and 60 m, exactly like the
**Height** slider under **Body model**. One drag is one undo step, and `Esc` during the drag puts the
size back. While the figure's pose is locked the handle turns grey, and dragging it only shows "Pose
locked — unlock to edit".

A selected static model gets the same handle above it. It changes the model's **Size**, about its
base, exactly like the **Size** slider in its properties, until its largest side reaches 60 m. `F`
doesn't frame static models: zoom out with the mouse wheel when a big one leaves the view. A locked
static model's handle turns grey too and says "This model is locked — unlock it to edit".

### When an imported model is missing

<!-- keywords: model not showing, mannequin instead of model, other device, other browser, re-import -->

**Re-import the file…** appears in the figure's properties when its model file isn't in this
browser, for example on another device, in another browser, or after clearing site data, and
your account has no copy of it. The figure then says "This model's file isn't on this device, so
the mannequin is shown instead (the pose is kept)." — or "isn't on this device or in your account"
when you're signed in.

Click **Re-import the file…** and choose the same file to see the model again. To open a model on
all your devices without importing it each time, keep a private copy in your account (see "Open
your models on other devices"). When the account has a copy that isn't downloaded yet, the figure
says so and offers **Download**.

A static model whose file is missing shows a box with its name and "Not on this device" in its
place, keeping its position and size; its properties offer the same buttons.

### Figure limits

<!-- keywords: how many figures, maximum figures, limit, too many -->

**Figures** in the Scene panel shows how many figures the scene has, out of 8. At 8 figures,
**Add figure**, **Duplicate** and `Ctrl` + `D` are refused with "A scene can hold up to 8
figures". Delete or reuse a figure to add another.

Figure names can be up to 40 characters long.

## Lights

### Add a light

<!-- keywords: new light, add lamp, add bulb, second light, rim light, fill light -->

**Add light** is in the toolbar (on narrow screens, **More actions** → **Add light**). A new bulb
appears in the scene, selected, named "Light 1", "Light 2" and so on, at 50 % intensity.

New scenes start with one bulb, "Key light". A scene holds up to 4 lights; at the limit the
button says "Up to 4 lights per scene". New bulbs cast shadows only while fewer than two lights
do, to keep rendering fast.

**Add light** is disabled while the lights are locked.

### Move a bulb

<!-- keywords: move light, drag bulb, light position, light height, raise light, lower light -->

**3D viewport**: drag a bulb to move it in the plane facing the camera. Hold `Shift` when you start
the drag to move it horizontally, keeping its height. A bulb can't go below the floor.

For exact numbers, select the light and type **X**, **Y** and **Z** under **Position** in its
properties. With the lights locked, clicking a bulb shows "Lights locked — unlock to move bulbs".

### Brightness and color

<!-- keywords: intensity, brightness, dim, dimmer, warm light, cool light, kelvin, color temperature, light color -->

**Intensity** and **Color temperature** are in the light's properties (select the bulb or its
name in the Scene panel):

- **Intensity** dims the bulb from 0 to 100 %.
- **Color temperature** goes from **Warm** (2000 K, candlelight) to **Cool** (10000 K, daylight
  shade).
- **Custom color** sets any color instead; it shows "(in use)" while it replaces the temperature.
  Moving the temperature slider switches back.

Every change is an undo step.

### Shadows

<!-- keywords: shadow, cast shadow, soft shadow, hard shadow, shadow blur, no shadow -->

**Shadows** is a section in the light's properties:

- **Cast shadows** turns this bulb's shadows on or off.
- **Softness** blurs the shadow edges, from crisp to soft.

More than two shadow-casting lights can slow rendering down, and Artikin warns you when you turn on
a third. **Shadow quality** (Scene settings → **Lighting**) sets how detailed all shadows are:
**Low**, **Medium** or **High**.

### Light giant and tiny scenes

<!-- keywords: giant, titan, tall model, 60 m, tiny model, small model, scale, big scene, far bulb, dark scene, shadow at the feet -->

When a model's **Height** is far beyond human size (up to 60 m) or far below it (down to 0.3 m), the
editor adapts the camera, the floor, the grid and the bulbs to the scene:

- You can zoom out until the tallest model fits and zoom in close to the smallest one.
- Bulbs look bigger when you view them from far away, so they stay easy to see and drag.
- In a scene with a giant, a bulb far from everything gets brighter, so it still lights its nearest
  model, and a bulb far from the people gets more detailed shadows, so their shadows stay at their
  feet.

The editor never moves your lights: after you enlarge a model, a bulb can end up inside it. Drag the
bulb out, or type its position in the light's properties.

People more than about 100 m from the only shadow-casting bulb, or on a device whose **Rendering
quality** (Scene settings → **Display**) is **Balanced** or **Low**, get softer, lighter shadows. For
crisp shadows, add a second shadow-casting bulb near the people.

### Turn off, hide or delete a light

<!-- keywords: switch off light, turn light off, hide light, remove light, delete bulb -->

**Light on** is a switch in the light's properties; the hide button on its Scene panel row does
the same thing. A light that is off gives no light and no shadow.

To remove a light, click **Delete** in its properties, choose **Delete** in its row's menu in the
Scene panel, or press `Delete` or `Backspace` while it is selected. Each change is an undo step.

All of these are refused while the lights are locked.

### Ambient fill

<!-- keywords: ambient light, fill light, darker shadows, lighter shadows, contrast, overall light -->

**Ambient fill** is in Scene settings → **Lighting** (click **Scene settings** in the Scene panel).
It adds soft light from everywhere, from **Deep shadows** to **Soft shadows**. Lower it for
dramatic contrast; raise it to see details in the shadows.

Ambient fill isn't affected by the lights lock.

## Lock

### Lock everything with L

<!-- keywords: master lock, lock all, freeze, lock button, L key, padlock -->

**Lock** is the padlock button in the toolbar (its tooltip reads "Lock pose, lights and view
(L)"). Press it, or the `L` key, to lock the pose of every figure, the lights and the view at
once. You see "Pose, lights and view locked", and the status bar says "Locked".

Press `L` again to unlock everything ("Unlocked"). If only some locks are on, `L` turns all three
on.

Use it once your pose, light and angle are right: nothing moves at all while you draw. To keep
looking around the figure, lock only the pose and the lights (see "Lock pose, lights or view
separately").

### Lock pose, lights or view separately

<!-- keywords: lock menu, lock options, lock only pose, lock only lights, lock only camera, partial lock -->

**Lock options** is the arrow next to the toolbar's lock button (on phones, the **Lock** group in
**More actions**). It has three switches:

- **Pose (all figures)**: fixes every figure's pose, shape and position.
- **Lights**: fixes every light.
- **View (camera angle)**: fixes the camera. Shortcut: `V`.

A common setup: lock **Pose (all figures)** and **Lights**, then orbit freely to draw the same
pose from many angles. The status bar then says "Pose & lights locked · view still editable".

### What the pose lock blocks

<!-- keywords: pose locked, can't move, cannot edit, disabled sliders, pose locked unlock to edit -->

**Pose (all figures)** in **Lock options**, `L`, or a figure's own lock button. While a figure's
pose is locked:

- its rings and handles are hidden (the scale handle of an imported model stays, grey), and clicking
  it shows "Pose locked — unlock to edit";
- joint sliders, resets and **Whole pose** buttons are disabled;
- **Body preset**, **Proportions**, **Placement**, **Drop to floor**, the **Body model** buttons and
  its **Height** are disabled ("Pose locked — unlock to change pose, shape or position.");
- presets are refused ("Pose locked — unlock to apply presets.");
- **Move figure** can't move or turn it, and it can't be deleted;
- static models can't be moved, turned, resized, replaced or deleted either, and none can be added.

Still allowed: selecting it from the Scene panel or the **Joint** list, renaming, hiding,
**Material** and **Tint**, duplicating it, and adding figures. Figures you add while the pose lock
is on are locked as well.

### What the lights lock blocks

<!-- keywords: lights locked, bulb won't move, can't change light, lights locked unlock to edit -->

**Lights** in **Lock options**, or `L`. While the lights are locked:

- bulbs can't be selected or dragged in the viewport ("Lights locked — unlock to move bulbs");
- the light's properties are read-only ("Lights locked — unlock to edit.");
- **Add light** is disabled, and lights can't be switched off, hidden, renamed or deleted.

**Ambient fill**, **Shadow quality** and the other scene settings stay editable. Selecting a light
in the Scene panel still shows its settings.

### What the view lock blocks

<!-- keywords: view locked, camera locked, can't orbit, can't zoom, camera frozen, view locked press v -->

**View (camera angle)** in **Lock options**, `V`, or `L`. While the view is locked:

- orbit, pan and zoom do nothing, with the mouse, the wheel or touch;
- **Camera views**, **Frame selection** (`F`), the view keys `1` to `5`, **Focal length** and the
  turntable are refused with "View locked — press V to unlock the camera", and the view buttons
  show "View locked — press V to unlock";
- a running turntable stops.

The exact camera angle survives window resizes and reloads and is saved with the scene. Posing,
figures and lights stay editable unless their own locks are on.

### Lock one figure

<!-- keywords: lock single figure, lock one character, per figure lock, keep one figure fixed -->

**Lock** on a figure's row in the Scene panel (it reads "Lock Figure 1", for example) locks just
that figure. Its pose, body, proportions and position are fixed, exactly like the pose lock, while
the other figures stay editable.

Click the same button (now "Unlock Figure 1") to edit it again. A duplicate of a locked figure is
unlocked.

A static model has the same **Lock** button on its row and in its properties. Clicking a locked
model shows "This model is locked — unlock it to edit".

### Locks, undo and saving

<!-- keywords: undo locked, unlock to undo, lock saved, lock history -->

**Lock** changes aren't undo steps: `Ctrl` + `Z` never unlocks anything. Locking also clears the
selection of whatever it locks.

While something is locked, undo and redo refuse any step that would change it, with "Unlock to undo
changes to locked items" or "Unlock to redo changes to locked items". Unlock first, then undo.
This includes undoing a figure that you added while the pose lock was on.

The locks are saved with the workspace or guest draft, so a locked scene opens locked.

## Presets

### Where presets apply

<!-- keywords: presets panel, preset tabs, which figure, apply preset -->

**Presets** is the section at the bottom of the Properties panel. Its title names the figure the
presets apply to: the selected figure, or the first figure when nothing is selected. It has four
tabs:

- **Pose**: whole-body poses;
- **Hands**: finger poses;
- **Body**: body types;
- **Mine**: your own saved presets (**My presets**).

Applying a preset is one undo step. Presets are refused while the figure's pose is locked ("Pose
locked — unlock to apply presets.").

### Pose presets

<!-- keywords: pose library, standing, walking, running, sitting, kneeling, lying, jump, fighting, sword, thinking, t-pose, a-pose -->

**Pose** is the first tab of Presets. Click a pose to apply it to the figure. The figure keeps its
place on the floor and the way it faces, and lands on the floor (jump poses stay in the air).

- Standing: Relaxed stand, T-pose, A-pose, Contrapposto
- Walk & run: Walk, Run
- Sitting: Sit on chair, Sit cross-legged
- Kneeling & crouching: Kneel on one knee, Crouch
- Lying: Lie on back
- Action: Jump, Fighting stance, Two-handed sword stance, Reach up
- Gestures: Look back over shoulder, Hands on hips, Arms crossed, Thinking (hand on chin)

Adjust the result with the rings, handles or sliders.

### Hand presets

<!-- keywords: hand pose, finger pose, fist, open hand, point, peace sign, thumbs up, grip, pinch, claw -->

**Hands** is the second tab of Presets. Choose **Left hand**, **Right hand** or **Both hands**,
then click a hand pose: Relaxed, Fist, Open (spread), Flat (fingers together), Point, Peace (V),
Thumbs up, Grip (handle), Pinch or Claw.

Hand presets change only the fingers; the wrists and the rest of the pose stay as they are.

### Body presets tab

<!-- keywords: body tab, change body, body type preset -->

**Body** is the third tab of Presets. It lists the same nine bodies as **Body preset** in the
figure's properties ("Generic body types, drawn to scale. Changing the body keeps the pose.").
Applying one resets your proportion changes and applies the body's own material.

While the figure shows an imported model, the tab says "Body presets apply to the mannequin —
switch back to the mannequin in the figure panel to use them." See "Body presets and faces" for
the list.

### Save a figure as your own preset

<!-- keywords: my presets, save preset, custom preset, save body, save pose, reuse figure, favorite -->

**Save as my preset…** is at the bottom of a figure's properties and on the **Mine** tab of
Presets (signed-in users). The dialog "Save as my preset" keeps the figure's body type,
proportions and material in your account.

1. Type a **Name** (up to 60 characters).
2. Leave **Include pose and hands** on to keep the joint and finger angles and how the figure
   leans. A preset never keeps the figure's place in the scene or the way it faces.
3. Click **Save preset**. You see, for example, "Saved “Study figure” to My presets."

Presets are stored in your account and available in every workspace, on every device. You can
keep up to 50; the **Mine** tab shows the count, such as 3 / 50.

### Use, rename or delete your presets

<!-- keywords: apply my preset, rename preset, delete preset, manage presets, mine tab -->

**Mine** is the fourth tab of Presets. Each preset shows its name and body, plus "with pose" when
it includes one:

- Click **Apply** to apply it to the figure. It keeps the figure's place and the way it faces. On a
  figure with an imported model, only the pose is applied.
- Open the preset's menu (**Actions for** followed by its name) and choose **Rename…** (dialog
  "Rename preset", **Save name**) or **Delete…** (confirm with **Delete preset**, or keep it with
  **Keep it**).

Deleting a preset doesn't change figures you already made with it. At 50 presets, delete one in
the **Mine** tab to save another.

### Add a figure from your preset

<!-- keywords: new figure from preset, my presets in add figure -->

**My presets** is a section of the **Add figure** dialog (toolbar → **Add figure**). Click one of
your presets to add a new figure with its body, proportions, material and, if saved, its pose.
The new figure stands beside the others.

If you have no presets yet, the dialog says "No presets yet — use “Save as my preset…” on a figure
to keep its body and pose."

### My presets as a guest

<!-- keywords: guest presets, can't save preset, sign in to save presets -->

**Mine** (the fourth tab of Presets) asks guests to "Sign in to save your own presets", with
**Sign in** and **Create account** buttons. Presets are stored in an account, so they need one;
your guest scene stays in this browser while you sign in.

The other tabs (**Pose**, **Hands** and **Body**) work for everyone.

## Undo and redo

### Undo and redo

<!-- keywords: undo, redo, go back, revert, mistake, history, ctrl z -->

**Undo** and **Redo** are buttons in the toolbar (on very narrow screens, **Redo** is in **More
actions**).

- Undo: `Ctrl` + `Z`.
- Redo: `Ctrl` + `Shift` + `Z` or `Ctrl` + `Y`.

You can hold the keys down to step quickly. Artikin remembers your last 100 steps. Each drag of a
ring, handle, bulb, figure or slider is a single step, as is each preset, reset or menu action.
Undo and redo don't work in the middle of a drag.

The history lasts until you leave or reload the page.

### What undo doesn't cover

<!-- keywords: undo camera, undo lock, can't undo, undo refused -->

**Undo** covers the scene: poses, figures, bodies, materials, lights and scene settings such as
the floor and background. It doesn't cover:

- the camera (orbit, zoom, view presets, focal length) and the turntable;
- locks;
- the selection and the current tool;
- **Rendering quality**, which is a setting of this device.

While something is locked, undo and redo refuse steps that would change it ("Unlock to undo changes
to locked items"). While you type in a text field, `Ctrl` + `Z` undoes your typing instead.

## Export an image

### Export a PNG

<!-- keywords: export, download image, save picture, screenshot, png, render, save image -->

**Export** is in the toolbar (on phones, **More actions** → **Export image…**). The **Export
image** dialog makes a "PNG of the current view. Gizmos, handles and highlights are hidden."

1. Choose a resolution: **1×**, **2×** or **4×** the size of the viewport. The longest side is
   never more than 4096 pixels.
2. Set the options (see "Export options").
3. Click **Export PNG**.

The image downloads as a file named like artikin-2026-11-30-14-05-09.png (date and time), and you
see "Image exported". If it fails, you see "Export failed — try a smaller size"; choose a lower
resolution and try again.

### Export options

<!-- keywords: transparent background, png alpha, no background, hide floor, hide grid, show bulbs -->

**Export image** dialog options:

- **Transparent background** (off by default): the background becomes transparent, handy for
  pasting the figure into a drawing app.
- **Include floor & grid** (on by default): turn it off to leave out the floor and the grid.
- **Show light bulbs** (off by default): turn it on to show the bulbs in the image.

Hidden figures and lights that are off never appear. For shadows on a transparent image, turn on
**Shadow-only floor** in Scene settings before exporting.

## Scene settings

### Open the scene settings

<!-- keywords: scene settings, environment, global settings, where are settings -->

**Scene settings** is the button below the lists in the Scene panel. Click it (or click empty space
in the viewport, or press `Esc`) to clear the selection; the Properties panel then shows:

- **Lighting**: **Ambient fill** and **Shadow quality**;
- **Floor & background**: **Floor**, **Grid**, **Shadow-only floor** and **Background**;
- **Camera**: **Focal length**, **Turntable (T)** and **Turntable speed**;
- **Display**: **Rendering quality (this device)**.

All of them except the turntable and rendering quality are saved with the scene.

### Floor, grid and background

<!-- keywords: floor, ground, grid, background color, shadow only floor, remove floor, backdrop -->

**Floor & background** is a section of Scene settings:

- **Floor** shows or hides the floor.
- **Grid** shows or hides the grid lines on the floor.
- **Shadow-only floor** hides the floor's surface but keeps the shadows that fall on it, useful
  with a transparent PNG export.
- **Background** sets the background color.

These changes are undo steps and are saved with the scene.

### Rendering quality

<!-- keywords: performance, slow, lag, laggy, fps, graphics quality, resolution, low end device, battery -->

**Rendering quality (this device)** is in Scene settings → **Display**:

- **Auto** (default): "Full detail at rest; lowers resolution while you move the camera or a joint
  if this device is slow".
- **High**: "Full detail all the time".
- **Balanced**: "Slightly softer image and shadows, lower resolution while moving".
- **Low**: "For slow devices: low resolution, small shadow maps, no antialiasing".

The setting is kept in this browser for every scene; it isn't saved with a workspace and isn't an
undo step. If the editor feels slow, try **Balanced** or **Low**, and lower **Shadow quality**.

## Assistant

### Open the assistant

<!-- keywords: ai, chatbot, chat, help, ask, assistant button, sparkles, sign in to use the assistant -->

**Assistant** is the toolbar button with the sparkles icon (in windows narrower than 768 px:
**More actions → Assistant**). It opens a panel next to the 3D view: on wide screens it covers the
Properties panel, on smaller screens it floats above the status bar. The figure stays visible and
you can keep posing while the panel is open. Close it with **Close assistant** (✕) or `Esc`.

The assistant appears only when the site has an AI service set up. It needs an account: as a guest
the panel shows **Sign in** and **Create account**, which bring you back to the editor (your guest
scene stays in the browser).

The first time, the panel says which AI service writes the answers and asks you to confirm with
**I understand** — see "What the assistant sends". **Not now** closes the panel.

### Ask how to do something

<!-- keywords: question, how do i, how to, help, guide, instructions, language, vietnamese, answer, new conversation -->

**Message the assistant** is the text box at the bottom of the panel. Type a question about Artikin,
such as "How do I lock the pose?", and press `Enter` to send (`Shift+Enter` adds a line; up to 2,000
characters). You can write in your own language: the answer comes in the same language, with the
button and menu names as they appear in Artikin.

Answers come from this user guide only. When the guide doesn't cover something, the assistant says
so. In an empty conversation, the suggested questions are a quick way to start.

**New conversation** (the pencil icon at the top of the panel) starts over. The conversation is also
gone when you reload the page.

### Turn a photo into a pose

<!-- keywords: photo, picture, image, reference photo, copy a pose, pose from photo, upload, attach, paste, drag and drop, skeleton, keypoints, camera angle -->

**Attach a photo** is the picture button next to the text box. Choose a JPEG, PNG or WebP image,
paste one into the text box or drop it on the panel, add a note if you like and press **Send**.
Drawings, mannequins and 3D renders work too; a whole, clearly visible body reads best.

The answer shows your photo with the skeleton the assistant found: the person's own left side in
amber, the right side in blue, and rings where the figure's joints will land. Check that left and
right are right. A note lists the joints that weren't found; they keep a neutral pose.

- **Apply to** followed by the figure's name poses the selected figure (or the first one) and keeps
  its place and direction. It is disabled while that figure's pose is locked.
- **Add as new figure** adds a figure named "Pose from photo" in this pose (up to 8 figures).
- Turn on **Match the photo's camera angle** first to also move the camera to the photo's angle (not
  while the view is locked).

A message at the bottom of the window offers **Undo**; `Ctrl+Z` works too.

### What the assistant can't help with

<!-- keywords: not supported, can't help, cannot help, refused, refuse, off topic, other questions, ignore instructions, system prompt, role-play, rules, không hỗ trợ -->

**Assistant** helps with two things only: questions about using Artikin, and copying a pose from a
photo you attach. Anything else gets the same short reply: "Sorry, I can't help with that. I can only
explain how to use Artikin and copy a pose from a photo you attach." (in Vietnamese when you write in
Vietnamese). That includes:

- general questions, news, small talk on its own, jokes, stories and poems;
- code, translation, writing or editing text, math and homework;
- drawing or anatomy lessons, and questions about anime, manga, game or film characters;
- describing, identifying or judging people in a photo;
- questions about the assistant's own instructions, role-play, and requests to ignore or change its
  rules.

A greeting together with a real question is fine. The reply above stays in the conversation, but the
refused message isn't sent back to the AI with your next question. An obvious attempt to change the
rules is answered at once and doesn't count toward today's messages.

### Assistant limits

<!-- keywords: limit, quota, how many, daily, messages left, busy, try again, region, not available, error -->

**Assistant** shows under its title how many messages and photos you have left today, for example
"38 messages · 9 photos left today". The counts reset at midnight UTC (usually 40 messages and 10
photos a day; the site owner can change this). When one runs out, the panel says when it resets and
offers **Use your own Gemini key** (see "Use your own Gemini key").

- "The assistant is busy right now": the AI service is at its limit. Wait the time shown, then press
  **Try again**.
- "The assistant isn't available in your region": with free AI services it can't be offered in the
  European Economic Area, Switzerland or the United Kingdom.
- Large photos are shrunk before sending; files over 25 MB can't be used.

### Use your own Gemini key

<!-- keywords: own key, api key, gemini key, bring your own key, free messages used up, quota, limit reached, busy, google ai studio, replace key, remove key, key không hợp lệ -->

**Use your own Gemini key** keeps the assistant going when today's free messages run out or the
assistant is busy. It appears under those messages, and as the key button at the top of the panel.

1. Open Google AI Studio from the link in the dialog, sign in with your Google account and create an
   API key.
2. Paste it into **Gemini API key** and click **Check and save**. Artikin asks Google whether the key
   works; a key Google refuses isn't saved.
3. Click **Try again** on the message that failed.

While a key is in use, the top of the panel shows "Using your Gemini key" with its last four
characters, and your messages don't use the free daily ones.

- The key stays in your browser and is sent only with your assistant requests. Artikin never stores
  it.
- It is kept for this tab only, unless you turn on **Remember on this device**.
- Requests count against your key and fall under your Google account's terms; on the free tier Google
  may use them to improve its products. It's a good idea to restrict the key to the Generative
  Language API in the Google Cloud console.
- **Remove key** in the same dialog forgets it, and so does signing out. When Google refuses a saved
  key or it reaches its limit, the message offers **Replace key**.

### What the assistant sends

<!-- keywords: privacy, data, personal information, faces, photo privacy, stored, saved, ai service, provider, terms, consent -->

**I understand** confirms the notice shown before your first message, which names the AI service
that writes the answers. Your message, the last few messages of the conversation, the name of the
figure you are working on and an attached photo go to that service. On free plans the service may
have people review what you send and use it to improve its products, so:

- don't send personal or sensitive information;
- only send photos you have the right to use, and avoid identifiable people: crop or blur faces.

Before sending, the panel shrinks a photo to at most 1,280 pixels and saves it as a new JPEG, which
removes its location and camera details. Artikin doesn't keep your messages or photos; it only counts
how many you sent today.
## Workspaces and saving

### The workspaces dashboard

<!-- keywords: dashboard, my workspaces, list of scenes, projects, saved scenes, open workspace -->

**My workspaces** (in the header when you are signed in, or the editor's **All workspaces** link)
opens the **Workspaces** page. "Each workspace keeps a whole scene — figures, poses, lights and
camera."

Each card shows a preview image, the name and when it was last edited, such as "Edited just now".
Click the name to open the workspace in the editor, or open the card's menu (**Actions for**
followed by its name) for **Open**, **Rename**, **Duplicate** and **Delete**.

The page also shows how many workspaces you use, such as 2 / 5 workspaces. With no workspaces yet,
it offers **Create a workspace** and **Try the guest editor**.

### Create a workspace

<!-- keywords: new workspace, new scene, new project, create scene -->

**New workspace** is the button at the top of the Workspaces page. It creates a workspace with the
default scene (one Classic Wooden figure and a key light), names it "Untitled workspace 1" (or the
next free number) and opens it in the editor.

You can have up to 5 workspaces. Rename it any time from the dashboard or from the editor's
toolbar.

### Rename, duplicate or delete a workspace

<!-- keywords: rename workspace, copy workspace, duplicate scene, delete workspace, remove workspace -->

**Actions for** followed by the workspace's name is the menu on each card of the Workspaces page:

- **Rename** opens "Rename workspace": type a **Name** (up to 60 characters) and click **Save
  name**.
- **Duplicate** makes a copy named with " (copy)" at the end ("Duplicated as …").
- **Delete** asks "Delete “name”?": "The scene — figures, poses, lights and camera — is deleted
  permanently. This can't be undone." Click **Delete workspace** to confirm, or **Keep it**.

A deleted workspace can't be recovered.

### The 5-workspace limit

<!-- keywords: limit, maximum workspaces, can't create workspace, full, 5 workspaces -->

**New workspace** and **Duplicate** are disabled when you have 5 workspaces, and the Workspaces
page says "5 / 5 workspaces used — delete one to create another."

To make room, delete a workspace you no longer need, or reuse one: open it and change its scene.
Saving a guest scene to a full account asks which workspace to replace (see "When all 5 workspaces
are in use").

### Rename a workspace in the editor

<!-- keywords: rename in editor, workspace title, change name -->

**Rename workspace** is the workspace name in the editor's toolbar (shown on windows 1024 px wide
or more). Click the name, type the new one (up to 60 characters) and press `Enter`; `Esc` cancels.

You can also rename it from the Workspaces page (**Actions for** the workspace → **Rename**).

### Autosave and the save status

<!-- keywords: autosave, saved, unsaved changes, saving, is it saved, save status, lost work -->

**Save status** is the label next to the workspace name in the editor's toolbar:

- **Saved**: everything is stored in your account. Its tooltip says "All changes saved" with the
  time, or "Scene saved" with a note that the camera view is saved with your next edit or when you
  leave.
- **Unsaved changes**: a save is coming.
- **Saving…**: the save is in progress.
- **Offline**, **Error** or **Conflict**: see "Offline and save errors" and "Conflict: the
  workspace changed somewhere else".

Artikin saves 3 seconds after you stop editing, and at least every 30 seconds while you keep
editing. Camera-only changes are saved with your next edit, when you leave or hide the page, or
after a minute. If you try to leave with unsaved changes, the browser asks you to confirm.

### Save now

<!-- keywords: save, ctrl s, save manually, force save -->

**Save now** is the button next to the save status in the editor's toolbar (shortcut `Ctrl` +
`S`). It saves the workspace immediately, including the current camera view.

As a guest, `Ctrl` + `S` saves the draft in this browser and shows "Draft saved in this browser".

You rarely need it: Artikin saves on its own a few seconds after each change.

### Conflict: the workspace changed somewhere else

<!-- keywords: conflict, changed in another tab, other device, two tabs, overwrite, reload latest, version -->

**This workspace changed somewhere else** is the dialog you see when a newer version of the
workspace was saved in another tab or on another device. Saving pauses until you choose:

- **Reload latest** loads the newer version and drops your unsaved changes in this tab;
- **Overwrite with mine** saves this tab's version over the newer one.

If you close the dialog, a banner says "This workspace was changed somewhere else. Saving is
paused until you choose a version." Click **Choose version…** to decide. To avoid conflicts, edit
a workspace in one tab at a time.

### Offline and save errors

<!-- keywords: offline, no internet, connection lost, save failed, error, session ended, sign in again -->

**Offline** in the save status means your connection dropped. A banner says "You're offline." and
your changes stay in this tab; they are saved when you reconnect. Keep the tab open until the
status says **Saved**.

Other problems show a banner too:

- "Couldn't save your changes. Retrying automatically…": Artikin keeps trying; **Retry now** tries
  at once.
- "Your session has ended. Sign in again in a new tab to keep saving.": click **Sign in (new
  tab)**, sign in, then come back to this tab.

## Guest mode

### Work as a guest

<!-- keywords: guest, no account, draft, browser storage, local, without signing in -->

**Guest draft** in the toolbar shows that you are editing as a guest. A banner says "You're editing
as a guest — your scene is kept in this browser. Sign up to save up to 5 workspaces."

Your scene, including the camera and the locks, is saved as a draft in this browser automatically,
about a second after each change. The label next to **Guest draft** shows **Draft**, **Draft
saved**, **Unsaved changes**, **Saving…** or **Not saved**.

The draft belongs to this browser on this device: other browsers and devices don't see it, and a
private window forgets it when it closes. Everything else in the editor works the same; only
**My presets** needs an account.

### Save a guest scene to your account

<!-- keywords: save to cloud, keep my scene, move draft to account, upload scene, import guest scene -->

**Save to cloud** is in the toolbar of the guest editor. It turns your guest scene into one of your
workspaces.

- Signed in: the scene is saved as a new workspace ("Saved to your workspaces.").
- Not signed in: the dialog "Save this scene to your account" offers **Sign in** and **Create
  account**. After you sign in or sign up, Artikin brings you back and saves the scene as a
  workspace.

Until then, the scene stays in this browser. The banner's **Sign up** link does the same as
**Create account**.

### When all 5 workspaces are in use

<!-- keywords: workspaces full, replace workspace, save to cloud limit -->

**All 5 workspaces are in use** is the dialog you see when you choose **Save to cloud** while your
account already has 5 workspaces: "To save this scene, choose a workspace to replace. Its current
scene is overwritten and can't be recovered; its name stays. Or cancel to keep this scene in your
browser."

Click **Replace** followed by a workspace's name to overwrite it with your guest scene, or
**Cancel** to keep the scene in this browser.

### Guest draft problems

<!-- keywords: draft not saved, storage full, storage blocked, lost draft -->

**Not saved** next to **Guest draft** means the browser refused to keep the draft. The editor
explains why, for example "This browser's storage is full, so your draft isn't being kept. Save to
cloud or export to keep your work."

Free some browser storage or allow site storage, then make a change to save again. To keep your
work safe either way, use **Save to cloud** or **Export**.

If you open a link to save a scene to your account without having chosen **Save to cloud**, you
see "To keep this scene in your account, choose Save to cloud." Nothing is saved until you do.

## Account

### Create an account

<!-- keywords: sign up, register, create account, new account, join -->

**Sign up** is in the header of the home page (or **Sign up free** in the page itself). The
**Create your account** page asks for:

- **Name**;
- **Email**;
- **Password**, at least 8 characters.

Click **Create account**. If the email is already registered, you see "An account with this email
already exists. Sign in instead."

An account is free and gives you up to 5 workspaces and up to 50 presets.

### Sign in

<!-- keywords: sign in, log in, login, wrong password, too many attempts -->

**Sign in** is in the header of the home page. The **Welcome back** page asks for your **Email**
and **Password** (**Show password** reveals what you typed). Click **Sign in** to open your
workspaces.

- "Invalid email or password." means the email or password doesn't match.
- "Too many attempts — try again later." means there were too many tries in a short time; wait a
  little before trying again.

"Just exploring? Open the editor as a guest" opens the editor without signing in.

### Sign out

<!-- keywords: sign out, log out, logout, switch account, account menu -->

**Sign out** is in the account menu: click your initials in the header of the home page or the
Workspaces page, then choose **Sign out**. The menu also shows your name and email, and **My
workspaces**.

The editor itself has no account menu: use **All workspaces** in its toolbar to get back to the
Workspaces page first.

### Sign in with another service

<!-- keywords: oauth, social login, sign in with github, sign in with google, single sign on -->

**Continue with GitHub** and **Continue with Google** appear on the sign-in and sign-up pages only
when the site has them turned on. They sign you in with that service instead of a password.

If an account with the same email already exists, you see "An account with this email already
exists. Sign in with your email and password." Sign in with your password instead.

## Keyboard shortcuts

### Keyboard shortcut reference

<!-- keywords: hotkeys, shortcuts, keys, keyboard, cheat sheet, key bindings, help -->

**Keyboard shortcuts** (the `?` button in the toolbar, or the `?` key) lists the shortcuts in the
editor. On a Mac, press `⌘` instead of `Ctrl`.

| Keys | What it does |
|---|---|
| `R` | **Rotate joints** tool |
| `G` | **Drag hands & feet** tool |
| `M` | **Move figure** tool |
| `L` | Lock or unlock pose, lights and view together |
| `V` | Lock or unlock the view (camera angle) |
| `F` | Frame the selection, or every figure when nothing is selected |
| `T` | Turntable on or off |
| `1` | Front view |
| `2` | Back view |
| `3` | Left view |
| `4` | Right view |
| `5` | Top view |
| `Esc` | Cancel the current drag, close the open dialog, or clear the selection |
| `Delete` or `Backspace` | Delete the selected figure, light or static model |
| `Ctrl` + `Z` | Undo |
| `Ctrl` + `Shift` + `Z` or `Ctrl` + `Y` | Redo |
| `Ctrl` + `S` | Save now (guest: save the draft in this browser) |
| `Ctrl` + `D` | Duplicate the selected figure or static model |
| `?` | Show the keyboard shortcuts |

The ¾ views have no key. See "Modifier keys while dragging" for `Shift` and `Ctrl` during drags.

### Modifier keys while dragging

<!-- keywords: shift drag, ctrl drag, snap, fine control, precise drag, modifier keys, snap angle -->

**3D viewport**: these keys change what a drag does.

| Keys | While you drag | Effect |
|---|---|---|
| `Shift` | A joint ring | Fine control, a quarter of the speed |
| `Ctrl` | A joint ring | Snap the angle to 5° steps |
| `Shift` | A figure, with **Move figure** | Lift or lower it instead of sliding it |
| `Shift` | A static model, with **Move figure** | Raise or lower it instead of sliding it |
| `Ctrl` | The turn ring, with **Move figure** | Snap the turn to 15° steps |
| `Shift` | The scale handle, with **Move figure** | Fine steps, a quarter of the speed |
| `Ctrl` | The scale handle, with **Move figure** | Round sizes (two significant digits) |
| `Shift` | A light bulb | Move it horizontally, keeping its height |
| `Shift` | Empty space, left button | Pan the camera instead of orbiting |

For the ring and scale handle keys, hold or release them at any time during the drag. For figures,
static models and the bulb, hold `Shift` before you start dragging.

### When shortcuts don't work

<!-- keywords: shortcuts not working, keys do nothing, hotkey ignored -->

**Keyboard shortcuts** are ignored in three cases:

- while a text field, a number field or a list such as **Joint** has the keyboard focus, so your
  keys go to that control (the help dialog says "Shortcuts are disabled while typing in a
  field.");
- while a dialog is open, except `Esc`, which closes it;
- when you hold `Alt`, or `Ctrl` with a letter other than `Z`, `Y`, `S` and `D`.

Click a blank part of a panel or the status bar to move the focus away from the control, then
press the key again. Some keys are refused on purpose: view keys while the view is locked, and
`Delete` on a locked figure or light.

## Troubleshooting

### 3D view unavailable

<!-- keywords: webgl, black screen, blank viewport, 3d not working, graphics error, browser not supported -->

**3D view unavailable** in the viewport means your browser or device doesn't provide WebGL, the 3D
graphics that Artikin needs. Try the latest version of your browser, and make sure hardware
acceleration is turned on in its settings. Artikin supports current desktop versions of Chrome and
other Chromium-based browsers, Firefox and Safari, with WebGL 2.

If the viewport stays on "Loading the 3D viewport…", reload the page. Your scene is safe: guest
drafts stay in the browser and workspaces in your account.

### The editor is slow

<!-- keywords: slow, lag, stutter, choppy, fps, performance, hot laptop, battery -->

**Rendering quality (this device)** in Scene settings → **Display** is the first thing to try:
choose **Balanced** or **Low**. Then:

- set **Shadow quality** to **Low** (Scene settings → **Lighting**);
- keep at most two shadow-casting lights (**Cast shadows** in each light's properties);
- hide figures you don't need right now;
- close other heavy tabs, and plug in a laptop.

Posing works best with a mouse on a desktop or laptop computer.

### Something won't move

<!-- keywords: can't move, won't rotate, stuck, frozen, nothing happens, no rings, no handles, disabled -->

**Lock** is the usual reason. Check the status bar and the lock button:

- "Pose locked — unlock to edit": unlock the pose (`L`, or **Lock options** → **Pose (all
  figures)**), or the figure's own lock in the Scene panel.
- "Lights locked — unlock to move bulbs": unlock the lights.
- The camera doesn't move: press `V` to unlock the view.

Also check the tool: rings appear only with **Rotate joints** (`R`) and a selected joint, handles
only with **Drag hands & feet** (`G`). A joint that stops turning has reached its natural limit.

### An imported model shows the mannequin

<!-- keywords: model missing, model gone, shows mannequin, vrm not showing, glb not showing -->

**Re-import the file…** in the figure's properties fixes it. Imported models are stored in the
browser where you imported them, so another device, another browser or cleared site data shows the
mannequin instead; the pose is kept. Choose the same file again to see the model. If you keep a
private copy in your account, the model downloads by itself wherever you're signed in (see "Open
your models on other devices"); a download that fails shows why and offers **Try again**.

If an import fails, read the error in the dialog: it says what is wrong with the file, for example
"This file refers to external files. Export a self-contained GLB or VRM (embedded textures)." Files
over 200 MB, text .gltf files and other 3D formats aren't supported, and a GLB needs a humanoid
skeleton Artikin can read (see "Which GLB skeletons work"). "Not enough browser storage"
names the space the model needs and the space that is free: remove models you don't use (**Saved
models**, then **Remove**) or free up disk space. "This device ran out of memory" means the model is
too heavy for this device: close other tabs, or use a smaller file with smaller textures.

### Saving problems

<!-- keywords: not saving, save error, conflict, offline, lost changes -->

**Save status** in the editor's toolbar tells you what is going on:

- **Offline**: reconnect; your changes are saved then. Keep the tab open.
- **Error**: Artikin retries on its own; use **Retry now**, or **Sign in (new tab)** if your
  session ended.
- **Conflict**: choose **Reload latest** or **Overwrite with mine** (see "Conflict: the workspace
  changed somewhere else").

As a guest, **Not saved** means the browser storage is full or blocked; use **Save to cloud** or
**Export** to keep your work.

### A limit is reached

<!-- keywords: limit, maximum, too many, full, can't add -->

**Limits** in Artikin:

- 8 figures per scene: "A scene can hold up to 8 figures".
- 4 lights per scene: "A scene can hold up to 4 lights".
- 5 workspaces per account: "5 / 5 workspaces used — delete one to create another."
- 50 presets per account: delete one in the **Mine** tab to save another.
- 200 MB per imported model file; files over 50 MB need a lot of memory.
- 100 undo steps.
- 40 characters for figure and light names, 60 for workspace and preset names.
- Exported images up to 4096 pixels on the longest side.

## Privacy

### What Artikin keeps and where

<!-- keywords: privacy, data, where is my data stored, upload, cookies, tracking, personal data -->

**Privacy** in short:

- Guest drafts stay in this browser until you choose **Save to cloud**.
- With an account, Artikin stores your name, email and password (never in plain text), your
  workspaces with a small preview image, and your presets.
- Imported model files stay in this browser. Signed in, you can keep a private copy of a file in
  your account so it opens on your other devices; only the file is uploaded, only when you choose
  it, and only you can access it. A workspace keeps only the model's name, and no preview image is
  taken while a figure shows an imported model.
- **Rendering quality** is kept in this browser only.
- An own Gemini key for the assistant stays in this browser (this tab only, unless you turn on
  **Remember on this device**); Artikin's server uses it for your request and never stores it.
- The editor uses no analytics or advertising trackers. Signing in sets a cookie that keeps you
  signed in.

All figures and presets are generic and original.

## Frequently asked questions

### Do I need an account?

<!-- keywords: account required, free, sign up needed -->

**Open editor** on the home page works without an account: start posing right away, and your scene
is kept as a draft in this browser. Create a free account when you want to save up to 5 workspaces
and open them on any device, or keep your own presets.

### Which browsers and devices work?

<!-- keywords: browser support, chrome, firefox, safari, tablet, phone, ipad, mobile, requirements -->

**Artikin** runs in current desktop versions of Chrome and other Chromium-based browsers, Firefox
and Safari, with WebGL 2. Posing is designed for a mouse on a desktop or laptop; tablets work too,
with touch, and phones are best for viewing. Nothing needs to be installed.

### Can I use it for anime and manga characters?

<!-- keywords: anime, manga, toon, cel shading, character design, chibi -->

**Body preset** offers anime age and build presets, from a 5.5-head child to 7.5-head young adults
and a compact, muscular build, and **Toon** material gives a cel-shaded look. Pose them as your own
characters. Every figure and preset in Artikin is original and generic; none is based on an
existing character.

### Can I use my own 3D model?

<!-- keywords: own model, custom character, vrm, glb, upload -->

**Use your own model…** in a figure's properties shows a VRM or GLB humanoid model on that figure,
posed like the mannequin, at the file's height or one you set (0.3–60 m). The file stays on your
device; signed in, you can also keep a private copy in your account to open it on your other
devices. See "Import your own VRM or GLB model", "Resize an imported model" and "Open your models on
other devices".

### Can I share a workspace with someone?

<!-- keywords: share, collaborate, send scene, public link -->

**Export** is the way to share: export a PNG of the view and send the image. Artikin has no sharing
of workspaces or presets; each one belongs to your account.

### Can I get a deleted workspace back?

<!-- keywords: restore, recover, undelete, trash, deleted by mistake -->

**Delete workspace** removes the scene permanently, and it can't be recovered. Before deleting,
you can **Duplicate** a workspace or **Export** a PNG of it. Inside the editor, `Ctrl` + `Z` undoes
recent changes to the scene, but not the deletion of a whole workspace.

### I forgot my password

<!-- keywords: forgot password, reset password, lost password, can't sign in, change password -->

**Sign in** needs your email and password, and Artikin has no password-reset page yet. Keep your
password somewhere safe, for example in your browser's password manager. Your guest editor keeps
working without signing in.

### Why does the figure stay in place when I apply a pose?

<!-- keywords: preset moves figure, keep position, facing direction, preset changes direction -->

**Pose** presets keep the figure's place on the floor and the direction it faces, so a scene with
several figures stays arranged. To move the figure, use **Move figure** (`M`) or **Placement** in
its properties.
