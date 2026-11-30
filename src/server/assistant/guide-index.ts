/**
 * Retrieval over the user guide (`docs/USER_GUIDE.md`, format by S6: one `#` title, `##` topics,
 * self-contained `###` tasks, optional `<!-- keywords: … -->`) for the guide agent
 * (ARCHITECTURE §9.13). Pure TypeScript: BM25 over title, keywords, topic and body (title and
 * keywords weigh more), with a small Vietnamese → English term map so a Vietnamese question still
 * finds the English guide when the supervisor's English `searchQuery` is missing.
 */

export interface GuideSection {
  /** Slug of the topic and title, e.g. `lock/lock-the-pose`. */
  id: string;
  topic: string;
  title: string;
  /** Markdown body without the heading and keyword comments. */
  body: string;
  keywords: string[];
}

interface IndexedSection extends GuideSection {
  terms: Map<string, number>;
  length: number;
}

export interface GuideIndex {
  sections: readonly IndexedSection[];
  averageLength: number;
  documentFrequency: ReadonlyMap<string, number>;
}

export interface RankedSection {
  section: GuideSection;
  score: number;
}

const STOP_WORDS = new Set(
  "a an and are as at be by can do does for from how i in is it me my of on or the this to what when where which with you your".split(" "),
);

/** Vietnamese phrases (diacritics removed) → English guide terms. Longer phrases first. */
const VI_TERMS: readonly (readonly [string, string])[] = (
  [
    ["phim tat", "shortcut keyboard key"],
    ["hinh nhan", "figure mannequin"],
    ["nhan vat", "figure"],
    ["goc nhin", "view camera angle"],
    ["goc may", "camera view angle"],
    ["mo khoa", "unlock lock"],
    ["khoa", "lock"],
    ["anh sang", "light"],
    ["bong do", "shadow"],
    ["bong", "shadow"],
    ["den", "light bulb"],
    ["tu the", "pose"],
    ["dang nhap", "sign in account"],
    ["dang ky", "sign up account"],
    ["dang", "pose"],
    ["xoay", "rotate orbit turn"],
    ["luu", "save"],
    ["xuat", "export"],
    ["hinh anh", "image photo"],
    ["anh", "image photo picture"],
    ["ngon tay", "finger hand"],
    ["ban tay", "hand"],
    ["tay", "hand arm"],
    ["chan", "leg foot"],
    ["dau", "head"],
    ["co the", "body"],
    ["than hinh", "body"],
    ["ty le", "proportions"],
    ["ti le", "proportions"],
    ["hoan tac", "undo"],
    ["lam lai", "redo"],
    ["chon", "select"],
    ["keo", "drag"],
    ["di chuyen", "move"],
    ["phong to", "zoom"],
    ["thu nho", "zoom"],
    ["xoa", "delete remove"],
    ["them", "add"],
    ["sao chep", "duplicate copy"],
    ["doi ten", "rename"],
    ["chat lieu", "material"],
    ["mau", "color material"],
    ["khung canh", "scene"],
    ["tai khoan", "account"],
    ["san", "floor"],
    ["doi xung", "mirror"],
    ["guong", "mirror"],
    ["tro ly", "assistant"],
  ] as const
).toSorted((a, b) => b[0].length - a[0].length);

/** Lowercase, without diacritics (`đ` → `d`). */
export function normalizeText(text: string): string {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[đĐ]/g, "d").toLowerCase();
}

function stem(token: string): string {
  return token.length > 3 && token.endsWith("s") && !token.endsWith("ss") ? token.slice(0, -1) : token;
}

export function tokenize(text: string): string[] {
  return normalizeText(text)
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 1 && !STOP_WORDS.has(token))
    .map(stem);
}

/** The query plus English terms for the Vietnamese phrases it contains. */
export function expandQuery(text: string): string {
  let rest = ` ${normalizeText(text).replace(/[^a-z0-9]+/g, " ")} `;
  const extra: string[] = [];
  for (const [phrase, terms] of VI_TERMS) {
    const pattern = ` ${phrase} `;
    if (rest.includes(pattern)) {
      extra.push(terms);
      rest = rest.split(pattern).join(" ");
    }
  }
  return `${text} ${extra.join(" ")}`;
}

function slug(text: string): string {
  return normalizeText(text).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "section";
}

const KEYWORDS = /<!--\s*keywords:\s*([\s\S]*?)-->/gi;

/** Splits the guide into `###` tasks (and `##` intros that have text of their own). */
export function parseGuide(markdown: string): GuideSection[] {
  const sections: GuideSection[] = [];
  let topic = "";
  let current: { topic: string; title: string; lines: string[] } | null = null;
  const flush = () => {
    if (!current) return;
    const raw = current.lines.join("\n");
    const keywords = [...raw.matchAll(KEYWORDS)].flatMap((match) =>
      (match[1] ?? "").split(",").map((word) => word.trim()).filter(Boolean),
    );
    const body = raw.replace(KEYWORDS, "").replace(/<!--[\s\S]*?-->/g, "").trim();
    if (body || keywords.length > 0) {
      sections.push({ id: `${slug(current.topic || current.title)}/${slug(current.title)}`, topic: current.topic, title: current.title, body, keywords });
    }
    current = null;
  };
  let inFence = false;
  for (const line of markdown.split(/\r?\n/)) {
    if (/^\s*```/.test(line)) inFence = !inFence;
    const heading = inFence ? null : /^(#{1,3})\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading) {
      const level = heading[1]?.length ?? 0;
      const text = heading[2] ?? "";
      flush();
      if (level === 1) topic = "";
      if (level === 2) {
        topic = text;
        current = { topic: text, title: text, lines: [] };
      }
      if (level === 3) current = { topic, title: text, lines: [] };
      continue;
    }
    current?.lines.push(line);
  }
  flush();
  return sections;
}

const TITLE_WEIGHT = 3;
const KEYWORD_WEIGHT = 3;

export function buildGuideIndex(sections: readonly GuideSection[]): GuideIndex {
  const documentFrequency = new Map<string, number>();
  const indexed = sections.map((section) => {
    const terms = new Map<string, number>();
    const add = (text: string, weight: number) => {
      for (const token of tokenize(text)) terms.set(token, (terms.get(token) ?? 0) + weight);
    };
    add(section.title, TITLE_WEIGHT);
    add(section.keywords.join(" "), KEYWORD_WEIGHT);
    add(section.topic, 1);
    add(section.body, 1);
    for (const term of terms.keys()) documentFrequency.set(term, (documentFrequency.get(term) ?? 0) + 1);
    const length = [...terms.values()].reduce((sum, count) => sum + count, 0);
    return { ...section, terms, length };
  });
  const averageLength = indexed.length > 0 ? indexed.reduce((sum, section) => sum + section.length, 0) / indexed.length : 1;
  return { sections: indexed, averageLength: averageLength || 1, documentFrequency };
}

const K1 = 1.2;
const B = 0.75;

/** Sections by BM25 score for the query (Vietnamese phrases expanded), best first; score > 0 only. */
export function rankGuideSections(index: GuideIndex, query: string): RankedSection[] {
  const terms = [...new Set(tokenize(expandQuery(query)))];
  const total = index.sections.length;
  const ranked: RankedSection[] = [];
  for (const section of index.sections) {
    let score = 0;
    for (const term of terms) {
      const frequency = section.terms.get(term);
      if (!frequency) continue;
      const df = index.documentFrequency.get(term) ?? 0;
      const idf = Math.log(1 + (total - df + 0.5) / (df + 0.5));
      score += (idf * frequency * (K1 + 1)) / (frequency + K1 * (1 - B + (B * section.length) / index.averageLength));
    }
    if (score > 0) {
      const plain: GuideSection = { id: section.id, topic: section.topic, title: section.title, body: section.body, keywords: section.keywords };
      ranked.push({ section: plain, score });
    }
  }
  return ranked.sort((a, b) => b.score - a.score || a.section.id.localeCompare(b.section.id));
}

/** Rough token count (≈ 4 characters per token). */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export function formatSection(section: GuideSection): string {
  return `### ${section.title}${section.topic && section.topic !== section.title ? ` (${section.topic})` : ""}\n${section.body}`;
}

/** The best sections that fit into `maxTokens`, best first (always at least the best one, cut to fit). */
export function selectGuideExcerpts(ranked: readonly RankedSection[], maxTokens = 2500, maxSections = 6): GuideSection[] {
  const chosen: GuideSection[] = [];
  let used = 0;
  for (const { section } of ranked.slice(0, maxSections)) {
    const cost = estimateTokens(formatSection(section));
    if (chosen.length === 0 && cost > maxTokens) {
      chosen.push({ ...section, body: section.body.slice(0, maxTokens * 4) });
      break;
    }
    if (used + cost > maxTokens) continue;
    chosen.push(section);
    used += cost;
  }
  return chosen;
}
