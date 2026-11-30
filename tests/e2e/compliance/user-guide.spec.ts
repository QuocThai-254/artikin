import { readFileSync } from "node:fs";
import path from "node:path";

import { expect, test } from "@playwright/test";

import { PROJECT_ROOT } from "../helpers/project-files";

/**
 * DOC-01, DOC-02 (TEST_PLAN §4.23) — the user guide must not drift from the editor. Its shortcut
 * table lists exactly the shortcuts the code defines (the help dialog's `SHORTCUTS` and the keys
 * handled by `handleEditorKey`), its drag-modifier table matches the gizmos, and the file keeps the
 * retrieval format the in-app guide agent relies on. Source files are read as text: no build, no
 * server, no browser.
 */

const GUIDE = "docs/USER_GUIDE.md";
const HELP_DIALOG = "src/features/editor/components/help-dialog.tsx";
const SHORTCUTS_HOOK = "src/features/editor/hooks/use-editor-shortcuts.ts";
const BONE_GIZMO = "src/features/editor/scene/bone-gizmo.tsx";
const MOVE_GIZMO = "src/features/editor/scene/move-gizmo.tsx";
const MOVE_FIGURE = "src/features/editor/scene/mannequin.tsx";

const SHORTCUT_TABLE = "Keyboard shortcut reference";
const MODIFIER_TABLE = "Modifier keys while dragging";
const MAX_SECTION_WORDS = 300;
const MAX_TABLE_COLUMNS = 4;
const KEYWORDS_COMMENT = /^<!-- keywords: [^<>]+ -->$/;

const read = (file: string) =>
  readFileSync(path.join(PROJECT_ROOT, file), "utf8").replace(/\r\n/g, "\n");

interface Section {
  level: number;
  title: string;
  body: string[];
}

/** Headings and the lines under each, outside code fences. */
function parseSections(markdown: string): Section[] {
  const sections: Section[] = [];
  let inFence = false;
  for (const line of markdown.split("\n")) {
    if (line.startsWith("```")) inFence = !inFence;
    const heading = inFence ? null : /^(#{1,6}) (.+)$/.exec(line);
    if (heading) sections.push({ level: heading[1].length, title: heading[2].trim(), body: [] });
    else sections.at(-1)?.body.push(line);
  }
  return sections;
}

/** Table rows as trimmed cells, without the `|---|` separator rows (the header row is kept). */
function tableRows(lines: readonly string[]): string[][] {
  return lines
    .filter((line) => line.startsWith("|"))
    .map((line) =>
      line
        .slice(1, line.endsWith("|") ? -1 : undefined)
        .split("|")
        .map((cell) => cell.trim()),
    )
    .filter((cells) => !cells.every((cell) => /^:?-+:?$/.test(cell)));
}

/** One spelling per key: "Ctrl/⌘" and "⌘" → "Ctrl", "Escape" → "Esc", letters upper case. */
function normalizeKey(key: string): string {
  const k = key.trim();
  if (/^(?:ctrl|ctrl\/⌘|⌘|cmd)$/i.test(k)) return "Ctrl";
  if (/^esc(?:ape)?$/i.test(k)) return "Esc";
  if (/^shift$/i.test(k)) return "Shift";
  return k.length === 1 ? k.toUpperCase() : k;
}

const combo = (keys: readonly string[]) => keys.map(normalizeKey).join(" + ");

/** A guide cell such as "`Ctrl` + `Shift` + `Z` or `Ctrl` + `Y`" → ["Ctrl + Shift + Z", "Ctrl + Y"]. */
function guideCombos(cell: string): string[] {
  return cell
    .split(/\s+or\s+/)
    .map((alternative) => combo([...alternative.matchAll(/`([^`]+)`/g)].map((m) => m[1])));
}

/** The help dialog's `SHORTCUTS` keys, split into key combos and drag gestures ("Shift + drag bulb"). */
function helpShortcuts(source: string): { combos: string[]; drags: string[] } {
  const block = /export const SHORTCUTS[^=]*=\s*\[([\s\S]*?)\n\];/.exec(source)?.[1] ?? "";
  const combos: string[] = [];
  const drags: string[] = [];
  for (const [, keys] of block.matchAll(/\[\s*"([^"]+)",\s*"[^"]+"\s*\]/g)) {
    for (const alternative of keys.split(" · ")) {
      if (/\bdrag\b/i.test(alternative)) drags.push(alternative);
      else combos.push(combo(alternative.split(" + ")));
    }
  }
  return { combos, drags };
}

/** Keys handled by `handleEditorKey`: mod + letter (with the Shift variant), `case` keys and VIEW_KEYS. */
function hookShortcuts(source: string): string[] {
  const keys = new Set<string>();
  for (const [, letter, shift] of source.matchAll(
    /mod && lower === "(\w)"\) \{\s*(if \(e\.shiftKey\))?/g,
  )) {
    keys.add(combo(["Ctrl", letter]));
    if (shift) keys.add(combo(["Ctrl", "Shift", letter]));
  }
  for (const [, key] of source.matchAll(/case "([^"]+)":/g)) keys.add(combo([key]));
  const viewKeys = /const VIEW_KEYS[^=]*=\s*\{([^}]*)\}/.exec(source)?.[1] ?? "";
  for (const [, key] of viewKeys.matchAll(/"([^"]+)":/g)) keys.add(combo([key]));
  return [...keys];
}

function section(sections: readonly Section[], title: string): Section {
  const found = sections.find((s) => s.level === 3 && s.title === title);
  expect(found, `${GUIDE} has a "### ${title}" section`).toBeDefined();
  return found as Section;
}

const sorted = (values: Iterable<string>) => [...new Set(values)].sort();

test.describe("DOC user guide stays in sync with the editor", () => {
  const sections = parseSections(read(GUIDE));

  test("DOC-01 the shortcut table lists exactly the editor's shortcuts @p1", () => {
    const help = helpShortcuts(read(HELP_DIALOG));
    const hook = hookShortcuts(read(SHORTCUTS_HOOK));
    expect(help.combos.length, `shortcuts parsed from ${HELP_DIALOG}`).toBeGreaterThanOrEqual(10);
    expect(hook.length, `shortcuts parsed from ${SHORTCUTS_HOOK}`).toBeGreaterThanOrEqual(10);

    const rows = tableRows(section(sections, SHORTCUT_TABLE).body).slice(1);
    const documented = sorted(rows.flatMap(([keys]) => guideCombos(keys)));
    const defined = sorted([...help.combos, ...hook]);
    expect(
      defined.filter((key) => !documented.includes(key)),
      `shortcuts missing from "${SHORTCUT_TABLE}" in ${GUIDE}`,
    ).toEqual([]);
    expect(
      documented.filter((key) => !defined.includes(key)),
      `shortcuts in ${GUIDE} that the editor doesn't define`,
    ).toEqual([]);
  });

  test("DOC-01 the drag-modifier table matches the gizmos @p1", () => {
    const rows = tableRows(section(sections, MODIFIER_TABLE).body).slice(1);
    const row = (key: string, target: RegExp) =>
      rows.find(([keys, what]) => guideCombos(keys).includes(key) && target.test(what));

    for (const gesture of helpShortcuts(read(HELP_DIALOG)).drags) {
      const [modifier, object] = [gesture.split(" + ")[0], gesture.split(/\s+/).at(-1) ?? ""];
      expect(
        row(normalizeKey(modifier), new RegExp(object, "i")),
        `a row for the help's "${gesture}"`,
      ).toBeDefined();
    }

    const bone = read(BONE_GIZMO);
    const ringSnap = /Math\.round\(value \/ (\d+)\) \* \1/.exec(bone)?.[1];
    expect(ringSnap, `ring snap step in ${BONE_GIZMO}`).toBeDefined();
    expect(row("Ctrl", /joint ring/i)?.[2], "Ctrl on a joint ring").toContain(`${ringSnap}°`);
    const fine = /shiftKey \? ([\d.]+) : 1/.exec(bone)?.[1] ?? "";
    const fineWords: Record<string, string> = { "0.25": "quarter", "0.5": "half" };
    expect(
      fineWords[fine],
      `fine-drag factor ${fine} in ${BONE_GIZMO} needs wording in the guide`,
    ).toBeDefined();
    expect(row("Shift", /joint ring/i)?.[2], "Shift on a joint ring").toContain(fineWords[fine]);

    const turnSnap = /Math\.round\(yaw \/ (\d+)\) \* \1/.exec(read(MOVE_GIZMO))?.[1];
    expect(turnSnap, `turn snap step in ${MOVE_GIZMO}`).toBeDefined();
    expect(row("Ctrl", /turn ring/i)?.[2], "Ctrl on the turn ring").toContain(`${turnSnap}°`);

    expect(read(MOVE_FIGURE), `Shift-drag of a figure in ${MOVE_FIGURE}`).toMatch(/shiftKey/);
    expect(row("Shift", /figure/i), "Shift on a figure with Move figure").toBeDefined();
  });

  test("DOC-02 the guide keeps the retrieval format @p1", () => {
    expect(
      sections.filter((s) => s.level === 1).map((s) => s.title),
      "exactly one # title, first",
    ).toEqual([sections[0]?.title]);
    expect(
      sections.filter((s) => s.level > 3).map((s) => s.title),
      "only ## topics and ### tasks",
    ).toEqual([]);

    const tasks = sections.filter((s) => s.level === 3);
    expect(tasks.length).toBeGreaterThan(50);
    const titles = tasks.map((s) => s.title);
    expect(
      titles.filter((title, i) => titles.indexOf(title) !== i),
      "### titles are unique",
    ).toEqual([]);

    const problems: string[] = [];
    for (const task of tasks) {
      const content = task.body.filter(
        (line) => line.trim() !== "" && !KEYWORDS_COMMENT.test(line.trim()),
      );
      const words = content
        .join(" ")
        .split(/\s+/)
        .filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
      if (words > MAX_SECTION_WORDS)
        problems.push(`"${task.title}": ${words} words (max ${MAX_SECTION_WORDS})`);
      if (!content[0]?.includes("**"))
        problems.push(`"${task.title}": doesn't open with a bold UI label`);
    }
    for (const s of sections) {
      for (const line of s.body) {
        const text = line.trim().replace(/`[^`]*`/g, "");
        if (/<[A-Za-z/!]/.test(text) && !KEYWORDS_COMMENT.test(text))
          problems.push(`"${s.title}": HTML other than a keywords comment`);
      }
      for (const cells of tableRows(s.body)) {
        if (cells.length > MAX_TABLE_COLUMNS)
          problems.push(`"${s.title}": a table with ${cells.length} columns`);
      }
    }
    expect(problems, `${GUIDE} retrieval format (TEST_PLAN DOC-02)`).toEqual([]);
  });
});
