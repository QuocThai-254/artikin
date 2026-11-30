import { describe, expect, it } from "vitest";

import { estimateTokens, formatSection, rankGuideSections, selectGuideExcerpts } from "./guide-index";
import { GUIDE_EXCERPT_TOKENS, loadGuide } from "./guide";

// Retrieval quality on the real docs/USER_GUIDE.md (S6's file; format: `##` topics, `###` tasks,
// optional keyword comments). Questions in English and Vietnamese, as users ask them.
describe("guide retrieval on docs/USER_GUIDE.md", async () => {
  const guide = await loadGuide();
  const top = (query: string, count = 3) => rankGuideSections(guide.index, query).slice(0, count).map(({ section }) => section.title);

  it("parses every task once, with unique ids", () => {
    const ids = guide.index.sections.map((section) => section.id);
    expect(ids.length).toBeGreaterThan(80);
    expect(new Set(ids).size).toBe(ids.length);
    expect(guide.contents).toContain("Keyboard shortcuts");
  });

  it.each([
    ["how do I lock the pose", "Lock pose, lights or view separately"],
    ["save my figure as preset", "Save a figure as your own preset"],
    ["phím tắt xoay camera", "Orbit, pan and zoom"],
    ["export a png with a transparent background", "Export options"],
    ["undo", "Undo and redo"],
    ["làm sao để thêm đèn", "Add a light"],
    ["import my own vrm model", "Import your own VRM or GLB model"],
    ["keyboard shortcuts", "Keyboard shortcut reference"],
    ["how do I turn a photo into a pose", "Turn a photo into a pose"],
    ["are my photos stored or sent anywhere", "What the assistant sends"],
  ])("%s → %s", (query, expected) => {
    expect(top(query)).toContain(expected);
  });

  it("sends at most about 2,500 tokens of excerpts", () => {
    for (const query of ["how do I lock the pose", "phím tắt", "lights shadows brightness color"]) {
      const excerpts = selectGuideExcerpts(rankGuideSections(guide.index, query), GUIDE_EXCERPT_TOKENS);
      expect(excerpts.length).toBeGreaterThan(0);
      expect(excerpts.reduce((sum, section) => sum + estimateTokens(formatSection(section)), 0)).toBeLessThanOrEqual(GUIDE_EXCERPT_TOKENS);
    }
  });
});
