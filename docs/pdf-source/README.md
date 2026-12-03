# PDF sources: `docs/Artikin-Kien-truc.pdf`

`docs/Artikin-Kien-truc.pdf` is the owner's architecture explainer in Vietnamese (43 pages, 25 figures). It covers the components, the request flow, the 3D editor, imported models, static models and their private copies in the account, resizing imported models, the AI assistant and its guardrails, hosting, where data lives and how it is checked. The owner asked for it in Vietnamese; everything else in the project stays English. The owner's standing request is to update the PDF whenever the architecture changes.

## Layout

| Path | Contents |
|---|---|
| `artikin-kien-truc.html` | The document (Vietnamese). Print CSS: A4, footer and page numbers from `@page` margin boxes, figures kept on one page |
| `figures/` | Figures made for the PDF: Mermaid sources (`*.mmd`) with their PNGs, and cropped app screenshots |
| `fonts/` | OFL-1.1 fonts: Be Vietnam Pro (text), JetBrains Mono (code), Noto Sans Math (→ ≤ ✓ only). `fonts.css` loads them; each family's license sits next to its files (CMP-09) |
| `render-pdf.mjs` | Renders the HTML to `docs/Artikin-Kien-truc.pdf` |
| `render-mermaid.mjs` | Renders one `figures/*.mmd` to the PNG next to it |

The other figures are the files in `docs/diagrams/` and `docs/screenshots/`, used in place. When `scripts/render-diagrams.mjs` regenerates the diagrams, the next PDF render picks them up.

| Figure | Image | Source |
|---|---|---|
| 1 System overview | `../diagrams/01-system-overview.png` | ARCHITECTURE diagram 01 |
| 2 Request routing | `../diagrams/03-request-routing.png` | diagram 03 |
| 3 Code layers and dependencies | `../diagrams/02-module-dependencies.png` | diagram 02 |
| 4 3D editor architecture | `../diagrams/07-editor-architecture.png` | diagram 07 |
| 5 Editor interaction states | `../diagrams/08-interaction-states.png` | diagram 08 |
| 6 Faces of the 9 body presets | `../screenshots/faces/faces-three-quarter.png` | screenshot |
| 7 Model import | `../diagrams/09-model-import.png` | diagram 09 |
| 8 A static model in the scene | `../screenshots/model-import/12-static-model-placed.png` | screenshot |
| 9 Resizing an imported model: Height in Body model and the scale handle | `../screenshots/model-import/14-figure-resized.png` | screenshot |
| 10 Saving and reusing My presets | `figures/h14-my-presets.png` | `figures/h14-my-presets.mmd` |
| 11 Mine tab and "Save as my preset" | `../screenshots/presets/my-presets-panel.png`, `../screenshots/presets/my-presets-save-dialog.png` | screenshots |
| 12 One assistant turn | `../diagrams/10-ai-assistant.png` | diagram 10 |
| 13 Assistant panel: notice, guide answer, photo → pose | `figures/assistant-consent.png`, `figures/assistant-guide.png`, `figures/assistant-pose.png` | crops of `../screenshots/assistant/` (mock provider) |
| 14 "Use your own Gemini key" dialog | `figures/assistant-own-key.png` | crop of `../screenshots/assistant/own-key-dialog.png` |
| 15 AI architecture (router + agents) | `figures/h17-ai-pattern.png` | `figures/h17-ai-pattern.mmd` |
| 16 Guardrail layers | `figures/h18-guardrails.png` | `figures/h18-guardrails.mmd` |
| 17 How one message is processed in code (the owner's flowchart) | `figures/h19-message-routing.png` | `figures/h19-message-routing.mmd` |
| 18 Fixed refusals in English and Vietnamese | `figures/assistant-refusal.png` | crop of `../screenshots/assistant/refusal.png` |
| 19 Sign-in and session checks | `../diagrams/06-sign-in-flow.png` | diagram 06 |
| 20 Autosave and conflicts | `../diagrams/11-cloud-autosave.png` | diagram 11 |
| 21 Build and deploy | `../diagrams/12-deployment.png` | diagram 12 |
| 22 Where data lives | `figures/h10-data-map.png` | `figures/h10-data-map.mmd` |
| 23 Data model | `../diagrams/04-data-model.png` | diagram 04 |
| 24 Standalone tables | `../diagrams/05-standalone-tables.png` | diagram 05 |
| 25 Validation layers (saving a workspace) | `figures/h13-validation-layers.png` | `figures/h13-validation-layers.mmd` |

The cover image is `../screenshots/landing/01-desktop.png`.

## Rebuild the PDF

1. Edit `artikin-kien-truc.html`. Mark new parts with `<span class="new">MỚI</span>`. Keep figure numbers consecutive, and update the cross-references ("Hình N", "mục N"), the figure notes in the table of contents, the cover date and the update note.
2. For a new or changed Mermaid figure, install `mermaid@11` in a scratch folder outside the project (for example `..\_workbench\mermaid`; it is not a project dependency, see AGENTS.md "Diagrams"), then run:

   ```powershell
   node docs/pdf-source/render-mermaid.mjs docs/pdf-source/figures/<name>.mmd <scratch>/node_modules/mermaid/dist/mermaid.min.js
   ```

3. Render the PDF. It overwrites `docs/Artikin-Kien-truc.pdf`; pass another path to try a change first:

   ```powershell
   node docs/pdf-source/render-pdf.mjs                                   # writes docs/Artikin-Kien-truc.pdf
   node docs/pdf-source/render-pdf.mjs test-results/pdf/Artikin-Kien-truc.pdf
   ```

   The script fails when an image or the text font doesn't load, then prints the page count.

4. Look at the changed pages, and at their neighbours: a figure that no longer fits moves to the next page.
5. Run the compliance project. CMP-12 checks every committed PDF: embedded fonts must be on the OFL allowlist, and the text, metadata and font names must hold no local paths, account names or workplace markers.

   ```powershell
   $env:E2E_SKIP_SERVER='1'; npx playwright test --project=compliance
   ```

6. Commit the PDF and its sources together. Each render stamps a new creation date, so don't commit a re-render that changes nothing else.

## Rules

- **Fonts:** use only the families in `fonts/fonts.css`. A character they lack makes Chromium fall back to a system font, which CMP-12 rejects. Add an OFL font for it, with its license next to the files, plus an `@font-face` rule with a `unicode-range` (as for "Artikin Symbols").
- **Content:** no local paths, machine or account names, secrets or real e-mail addresses (CMP-02, CMP-07). No copyrighted franchise or character names (IP-01).
- **Images:** local files only (no remote URLs). Screenshots come from the app with the mock AI provider; never use photos of real people.
