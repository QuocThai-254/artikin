# Scene scale (S2, ARCHITECTURE §9.14, ADR-075)

Owner request (2026-12-03): imported VRM/GLB models can be resized, also by dragging them bigger, with
every proportion kept. The editor adapts to figures from 0.3 m to 60 m and to people standing next to
them: camera reach and clip planes, framing, floor and grid, bulb size and power, shadows.

Captured from the editor (`/editor`, production build on localhost) with Playwright's bundled
Chromium on the D3D11 WARP software rasterizer (no GPU), 1280 × 800, cropped to the 3D canvas. The
model is a generated humanoid (original geometry, `artikin-test-humanoid-vrm1-t.vrm`) resized with
its **Height** field; the person is the Classic Wooden mannequin (1.75 m). Default lighting unless
noted; `07` comes from S6's RSZ-17 (`tests/e2e/editor/model-resize-view-qa.spec.ts`).

| File | Shows |
|---|---|
| `01-giant-and-person.png` | A 60 m model and a 1.75 m person (bottom right), framed whole: 20 m grid sections, no far clipping, the key bulb at the model's feet (bulbs are never moved) |
| `02-giant-soft-shadows.png` | The 60 m model lit by a shadow-casting bulb about 110 m away at full softness: no acne |
| `03-giant-zoomed-out.png` | The 60 m model seen from about 670 m with the Move tool: the turn ring and the scale handle stay visible, the grid reaches the horizon |
| `04-person-finger-up-close.png` | The person's hand next to the 60 m model at the closest orbit distance (0.3 m), a finger posed with its rings: no near clipping |
| `05-person-feet-grid.png` | The person's feet next to the 60 m model: the grid doesn't cut through the soles |
| `06-person-near-bulb-shadow.png` | The person with a bulb 1.1 m beside it in the giant scene: crisp shadow at the feet |
| `07-person-far-bulb-shadow.png` | RSZ-17 scene (b): the person lit by the key bulb 100 m away on the default Medium shadows, the shadow attached at the heels (19.0 luma deep at the feet, 22.3 with a bulb 5 m away) |
| `08-tiny-and-person.png` | A 0.3 m model next to the 1.75 m person, both framed |
| `09-tiny-finger-up-close.png` | The 0.3 m model's hand at the closest orbit distance (0.11 m), a finger posed: no near clipping |
| `10-tiny-shadow.png` | The 0.3 m model's shadow at its feet, with the person's shadow behind |
