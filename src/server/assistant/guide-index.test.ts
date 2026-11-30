import { describe, expect, it } from "vitest";

import {
  buildGuideIndex,
  estimateTokens,
  expandQuery,
  normalizeText,
  parseGuide,
  rankGuideSections,
  selectGuideExcerpts,
} from "./guide-index";

// Format contract of docs/USER_GUIDE.md (S6): one `#` title, `##` topics, self-contained `###`
// tasks, optional keyword comments.
const GUIDE = `# Artikin user guide

Intro text before the first topic.

## Posing figures

Pick a figure, then drag its joints.

### Lock the pose
<!-- keywords: lock, freeze, protect pose -->
Click **Lock pose** in the figure panel. A locked figure ignores joint drags.

### Mirror a pose
Use **Mirror** to copy one side onto the other.

## Camera and views

### Orbit, pan and zoom
<!-- keywords: rotate view, orbit, pan, zoom, mouse -->
Drag with the left mouse button to orbit. Shortcut: \`F\` frames the selection.

\`\`\`
# not a heading inside a code fence
\`\`\`

## Keyboard shortcuts

### Editor shortcuts
<!-- keywords: shortcut, hotkey, keyboard, keys -->
- \`Ctrl+Z\` undo, \`Ctrl+Shift+Z\` redo
- \`L\` toggles the pose lock

## Presets

### Save my figure as a preset
<!-- keywords: my presets, save preset -->
Open **Presets → Mine** and click **Save as my preset**.
`;

describe("parseGuide", () => {
  const sections = parseGuide(GUIDE);

  it("splits ### tasks within ## topics and keeps topic intros", () => {
    expect(sections.map((section) => section.id)).toEqual([
      "posing-figures/posing-figures",
      "posing-figures/lock-the-pose",
      "posing-figures/mirror-a-pose",
      "camera-and-views/orbit-pan-and-zoom",
      "keyboard-shortcuts/editor-shortcuts",
      "presets/save-my-figure-as-a-preset",
    ]);
  });

  it("reads keyword comments, strips them from the body and ignores headings in code fences", () => {
    const lock = sections.find((section) => section.title === "Lock the pose");
    expect(lock?.keywords).toEqual(["lock", "freeze", "protect pose"]);
    expect(lock?.body).not.toContain("<!--");
    const orbit = sections.find((section) => section.title === "Orbit, pan and zoom");
    expect(orbit?.body).toContain("# not a heading inside a code fence");
  });
});

describe("rankGuideSections", () => {
  const index = buildGuideIndex(parseGuide(GUIDE));
  const best = (query: string) => rankGuideSections(index, query)[0]?.section.title;

  it("finds the task for English questions", () => {
    expect(best("how do I lock the pose")).toBe("Lock the pose");
    expect(best("save my figure as preset")).toBe("Save my figure as a preset");
    expect(best("zoom the camera")).toBe("Orbit, pan and zoom");
  });

  it("finds English sections for Vietnamese questions (diacritics and phrases)", () => {
    expect(best("phím tắt")).toBe("Editor shortcuts");
    expect(best("làm sao để khóa dáng")).toBe("Lock the pose");
    expect(best("xoay góc nhìn camera")).toBe("Orbit, pan and zoom");
  });

  it("returns nothing for unrelated questions", () => {
    expect(rankGuideSections(index, "what is the weather in Hanoi")).toEqual([]);
  });
});

describe("helpers", () => {
  it("normalizes Vietnamese text and expands phrases", () => {
    expect(normalizeText("Phím TẮT đèn")).toBe("phim tat den");
    expect(expandQuery("phím tắt")).toContain("shortcut");
  });

  it("selects excerpts within the token budget, best first", () => {
    const ranked = rankGuideSections(buildGuideIndex(parseGuide(GUIDE)), "pose lock mirror");
    const chosen = selectGuideExcerpts(ranked, 60);
    expect(chosen.length).toBeGreaterThan(0);
    expect(chosen[0]?.title).toBe(ranked[0]?.section.title);
    expect(estimateTokens("abcd".repeat(10))).toBe(10);
    const huge = selectGuideExcerpts([{ section: { id: "a/b", topic: "A", title: "B", body: "x".repeat(10_000), keywords: [] }, score: 1 }], 100);
    expect(huge[0]?.body).toHaveLength(400);
  });
});
