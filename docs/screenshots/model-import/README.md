# Import your own model — screenshots (S8, gate G6)

Captured from the real editor (`/editor`, production build with `NEXT_PUBLIC_E2E=1` on
localhost) with Playwright's bundled Chromium headless shell on the D3D11 WARP software rasterizer
(no GPU), 1440 × 900. Every request to anything other than the local server was blocked and logged
during the capture: none was attempted, and no request carried model bytes.

**Only original test humanoids generated in code appear here** (`src/lib/model-import/testing/
humanoid-fixture.ts`: a VRM 1.0 in T-pose, a Mixamo-style GLB in A-pose measured in centimetres).
No third-party or character model is used, bundled or shown (PROJECT §15).

| File | Shows | Test ids |
|---|---|---|
| `01-import-dialog.png` | Import dialog: chosen file, the rights confirmation, the privacy note (the file and any picture of it stay on this device; no workspace thumbnail while a model is shown) | `model-import-dialog`, `model-import-file-input`, `model-import-rights`, `model-import-submit` |
| `02-vrm-imported-figure-panel.png` | The VRM on the default figure, selected as a whole (faint x-ray tint with rim glow); figure panel "Body model" section — mannequin-only controls (body preset, material, proportions) are hidden | `figure-model-section`, `figure-model-name`, `figure-model-replace`, `figure-model-use-mannequin` |
| `03-preset-and-fk-gizmo.png` | "Fighting stance" pose preset retargeted to the model; left forearm picked, FK gizmo rings on the elbow | `pose-preset-*`, `bone-picker` (S2/S5) |
| `04-ik-handles.png` | Drag tool: IK handles on the model's hands, feet, head and hips (the model's own limb lengths) | S2's IK handles |
| `05-picking-selected-and-hovered-bones.png` | Picking through the per-bone proxy capsules: left upper arm selected (with its gizmo), right thigh hovered | — |
| `06-vrm-glb-and-mannequin-shadows.png` | Front view: procedural mannequin, the VRM and the Mixamo-style GLB side by side; the models keep their own materials and cast/receive shadows | `add-figure-import-model` |
| `07-locked.png` | Master lock on: presets disabled, the scene still renders the models | S2's lock |
| `08-exported-png.png` | The file produced by Export PNG (1×): helpers and highlights hidden | `export-submit` (S2) |
| `09-missing-file-fallback.png` | Another browser profile without the files: both model figures show the mannequin with their pose kept, a notice and "Re-import the file…" | `figure-model-missing`, `figure-model-reimport` |
| `10-saved-models.png` | "Saved models" list (this browser only): use or remove | `local-models-dialog`, `local-model-item`, `local-model-use`, `local-model-remove` |

## Static models (ADR-074)

Captured by `tests/e2e/editor/static-models.spec.ts` (STM-01, STM-03) with `E2E_VISUAL=1`, at
1280 × 800, under the same conditions. The model is the generated humanoid exported without a
skeleton (`generateHumanoidFile(…, { skeleton: false })`).

| File | Shows | Test ids |
|---|---|---|
| `11-static-model-offer.png` | Import dialog after a file without a skeleton: the error says why it can't be posed, and the offer to import it as a static model | `model-import-error`, `model-import-static-offer`, `model-import-static` |
| `12-static-model-placed.png` | The static model moved, turned and resized: Move tool, selection box, floor turn ring; its panel (placement, rotation, hide, lock, duplicate, delete); the status bar names it and the Shift hint | `prop-panel`, `prop-position-*`, `prop-rotation-*`, `prop-size-input`, `status-hint` |
| `13-static-model-missing-file.png` | A workspace opened where the file isn't (not on this device, not in the account): a box with the model's name and "Not on this device" in its place, the notice and "Re-import the file…" | `static-model-placeholder`, `prop-model-missing`, `prop-model-reimport` |

## Resized imported model (ADR-075)

Captured at 1280 × 800 under the same conditions, from a production build of `85dce80` with
`NEXT_PUBLIC_E2E=1`, through the E2E fixtures (no request left localhost, no console error). The
model is the generated VRM 1.0 humanoid.

| File | Shows | Test ids |
|---|---|---|
| `14-figure-resized.png` | A figure showing the generated model resized to 10 m next to the wooden mannequin at 1.70 m: Move tool, the amber scale handle above its head (it scales the model about its floor point), the floor turn ring; its Body model section with the Height slider, the field and *Reset to file height* | `figure-model-height-slider`, `figure-model-height-input`, `figure-model-height-reset`; scene object `scale-handle` |
