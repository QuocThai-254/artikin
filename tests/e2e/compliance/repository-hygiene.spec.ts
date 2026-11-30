import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { userInfo } from "node:os";
import path from "node:path";
import { deflateSync } from "node:zlib";

import { expect, test } from "@playwright/test";

import { WORKPLACE_DENYLIST } from "../fixtures/denylists";
import { readPdf, type PdfContent } from "../helpers/pdf";
import {
  PROJECT_ROOT,
  RULE_DOCUMENTS,
  formatFindings,
  isIgnored,
  isMissingEntry,
  isPatternSource,
  listCommittableFiles,
  listProjectFiles,
  parseGitignore,
  scanFiles,
  type LineRule,
  type ProjectFile,
} from "../helpers/project-files";

/**
 * Repository hygiene (AGENTS.md "Compliance & safety", TEST_PLAN §4.20): workplace references,
 * local paths, secrets, test data and machine-configuration commands. The CMP-02 workplace check
 * scans every project file (git-ignored local files included, generated directories skipped); the
 * other checks scan every file that would be committed (CMP-02 local paths and account name:
 * documents and pattern files included). CMP-12 reads committed PDFs, which the line scanners skip
 * as binary: the CMP-02 rules run over their text, metadata and font name records, and their fonts
 * must be openly licensed. Findings name the file, line (or place in the PDF) and rule — never the
 * matched text.
 */

const PUBLIC_REGISTRY_HOSTS = new Set(["registry.npmjs.org", "registry.yarnpkg.com"]);

/**
 * Host of this machine's npm registry when it is neither public nor loopback (e.g. a private
 * mirror) — read at run time with the offline `npm config get`, so the repository never contains
 * it; `null` on machines that use the public registry.
 */
function privateRegistryHost(): string | null {
  try {
    const configured = execSync("npm config get registry --no-update-notifier", {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 30_000,
    }).trim();
    const { hostname } = new URL(configured);
    if (PUBLIC_REGISTRY_HOSTS.has(hostname) || ["localhost", "127.0.0.1", "[::1]"].includes(hostname)) return null;
    return hostname;
  } catch {
    return null;
  }
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Unit and E2E test sources (`*.test.ts`, `*.spec.tsx`, …). */
const isTestSource = (file: ProjectFile) => /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(file.path);

/** Service-account names that are ordinary words in documentation (e.g. "runner" on CI). */
const GENERIC_ACCOUNT_NAMES = new Set([
  "admin",
  "administrator",
  "codespace",
  "default",
  "dev",
  "guest",
  "node",
  "root",
  "runner",
  "test",
  "ubuntu",
  "user",
  "vscode",
]);

/**
 * Name of the local account running the audit — read at run time, so the repository never
 * contains it; `null` on CI and for generic service accounts.
 */
function localAccountName(): string | null {
  if (process.env.CI) return null;
  let name: string;
  try {
    name = userInfo().username;
  } catch {
    name = process.env.USERNAME ?? process.env.USER ?? "";
  }
  name = name.trim();
  return name.length >= 3 && !GENERIC_ACCOUNT_NAMES.has(name.toLowerCase()) ? name : null;
}

let registryHostLookup: { host: string | null } | undefined;

/** CMP-02 workplace rules: the machine-local markers, plus this machine's npm registry host when it is private. */
function workplaceRules(): { rules: LineRule[]; registryHost: string | null } {
  const rules: LineRule[] = WORKPLACE_DENYLIST.map((pattern, index) => ({ name: `workplace marker #${index + 1}`, pattern }));
  registryHostLookup ??= { host: privateRegistryHost() };
  const registryHost = registryHostLookup.host;
  if (registryHost) {
    rules.push({
      name: "host of this machine's npm registry mirror",
      pattern: new RegExp(`(?<![a-z0-9-])${escapeRegExp(registryHost)}(?![a-z0-9-])`, "i"),
    });
  }
  return { rules, registryHost };
}

/**
 * CMP-02 local-path rules: user-profile paths and the local account name apply everywhere; any
 * drive-letter path applies outside test sources.
 */
function localPathRules(): { everywhere: LineRule[]; outsideTests: LineRule[]; account: string | null } {
  // Documents fail too (since 2026-11-26): use project-relative paths such as `..\_workbench\<session>`.
  const everywhere: LineRule[] = [
    {
      name: "Windows user profile path",
      pattern: /(?<![A-Za-z0-9])[A-Za-z]:(?:\\+|\/)(?:Users|Documents and Settings)(?:\\+|\/)[^\\/\s"'`<>]+/i,
    },
    { name: "macOS user path", pattern: /(?:^|[\s"'(`=/])\/Users\/[^/\s"'`<>]+\// },
    { name: "Linux home path", pattern: /(?:^|[\s"'(`=/])\/home\/[^/\s"'`<>]+\// },
  ];
  const account = localAccountName();
  if (account) {
    everywhere.push({
      name: "local account name",
      pattern: new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(account)}(?![A-Za-z0-9])`, "i"),
    });
  }
  // Any drive-letter path (backslash, escaped backslash or forward slash): source drives, tool
  // caches, machine folders. Test sources may use synthetic ones as fixtures (file-name sanitizers).
  const outsideTests: LineRule[] = [
    { name: "Windows drive path", pattern: /(?<![A-Za-z0-9])[A-Za-z]:(?:\\+|\/)[A-Za-z0-9._$~-]/ },
  ];
  return { everywhere, outsideTests, account };
}

test.describe("CMP-02 separation from workplace material", () => {
  test("no workplace or internal references in any project file @p0", async ({}, testInfo) => {
    const { rules, registryHost } = workplaceRules();
    const files = listProjectFiles();
    testInfo.annotations.push({
      type: "info",
      description: `${files.length} project files scanned (committed and git-ignored; generated directories skipped); ${WORKPLACE_DENYLIST.length} workplace markers from the local list (${WORKPLACE_DENYLIST.length ? "present" : "missing — only the registry rule runs"}); registry-mirror rule ${registryHost ? "active" : "not needed (public registry)"}`,
    });
    // No exemptions: rule documents and pattern files are scanned too (the patterns are base64-encoded).
    const findings = scanFiles(rules, () => true, files);
    expect(formatFindings(findings)).toEqual([]);
  });

  test("no local absolute paths or local account name in committable files @p0", async ({}, testInfo) => {
    const { everywhere, outsideTests, account } = localPathRules();
    const files = listCommittableFiles();
    testInfo.annotations.push({
      type: "info",
      description: `${files.length} committable files scanned (documents included); account-name rule ${account ? "active" : "not applicable (CI or generic account)"}`,
    });
    const findings = [
      ...scanFiles(everywhere, () => true, files),
      ...scanFiles(outsideTests, (file) => !isTestSource(file), files),
    ];
    expect(formatFindings(findings), "local absolute paths or the local account name").toEqual([]);
  });
});

/**
 * Font families a committed PDF may name or embed (CMP-12): SIL Open Font License 1.1 only
 * (AGENTS.md rule 5). Keyed by the family part of the PostScript name (`BeVietnamPro-Bold` →
 * `BeVietnamPro`). Add a family only after checking its license.
 */
const OFL_PDF_FONT_FAMILIES = new Set([
  "Archivo", // the landing page's display face (next/font)
  "BeVietnamPro",
  "Geist", // the app's UI faces (next/font)
  "GeistMono",
  "JetBrainsMono",
  "NotoSansMath",
]);

const fontFamily = (postScriptName: string) => postScriptName.replace(/[-,].*$/, "");

let pdfCache: { file: string; content: PdfContent }[] | undefined;

/** Every committable PDF, read once per worker. */
function committedPdfs(): { file: string; content: PdfContent }[] {
  pdfCache ??= listCommittableFiles()
    .filter((file) => /\.pdf$/i.test(file.path))
    .flatMap((file) => {
      try {
        return [{ file: file.path, content: readPdf(readFileSync(path.join(PROJECT_ROOT, file.path))) }];
      } catch (error) {
        if (isMissingEntry(error)) return [];
        throw error;
      }
    });
  return pdfCache;
}

/** Line rules over a PDF's page text, strings, XMP metadata and font name records. */
function pdfTextFindings(file: string, content: PdfContent, rules: readonly LineRule[]): string[] {
  const findings = new Set<string>();
  for (const { where, text } of content.texts) {
    for (const line of text.split("\n")) {
      for (const rule of rules) {
        if (rule.pattern.test(line)) findings.add(`${file} ${where} (${rule.name})`);
      }
    }
  }
  return [...findings];
}

/** Font names whose family is not on the OFL allowlist, one finding per name. */
function pdfFontFindings(file: string, content: PdfContent): string[] {
  const findings = new Map<string, string>();
  for (const { where, name } of content.fontNames) {
    if (OFL_PDF_FONT_FAMILIES.has(fontFamily(name))) continue;
    // Font names are public, but one that is itself a workplace marker stays out of the output.
    const shown = WORKPLACE_DENYLIST.some((pattern) => pattern.test(name)) ? "a font named after a workplace marker" : `font ${name}`;
    if (!findings.has(shown)) findings.set(shown, `${file} ${where}: ${shown} is not on the OFL allowlist`);
  }
  return [...findings.values()];
}

/**
 * A one-page PDF shaped like Chromium's output: a Type 0 font with a ToUnicode map and an embedded
 * TrueType program (only a `name` table), text runs on one baseline drawn right to left in separate
 * text objects (as when a font-subset switch splits a word), a link and document info.
 */
function syntheticPdf(options: {
  runs: readonly string[];
  author: string;
  uri: string;
  fontName: string;
  copyright: string;
  unmappedGlyph?: boolean;
}): Buffer {
  const utf16 = (text: string) => Buffer.from(text, "utf16le").swap16();
  const characters = [...new Set(options.runs.join(""))];
  const code = (character: string) => (characters.indexOf(character) + 1).toString(16).padStart(4, "0");
  const toUnicode = [
    "/CIDInit /ProcSet findresource begin 12 dict begin begincmap",
    "1 begincodespacerange <0000> <FFFF> endcodespacerange",
    `${characters.length} beginbfchar`,
    ...characters.map((character) => `<${code(character)}> <${utf16(character).toString("hex")}>`),
    "endbfchar endcmap CMapName currentdict /CMap defineresource pop end end",
  ].join("\n");
  const runs = options.runs.map((run, index) => {
    const glyphs = [...run].map(code).join("") + (options.unmappedGlyph && index === 0 ? "FFFF" : "");
    return `BT /F1 10 Tf 1 0 0 -1 ${20 + 80 * index} 100 Tm <${glyphs}> Tj ET`;
  });
  const content = ["q 0.75 0 0 -0.75 0 200 cm", ...runs.reverse(), "Q"].join("\n");

  const records = [
    { nameId: 0, value: utf16(options.copyright) },
    { nameId: 6, value: utf16(options.fontName) },
  ];
  const nameTable = Buffer.alloc(6 + 12 * records.length);
  nameTable.writeUInt16BE(records.length, 2);
  nameTable.writeUInt16BE(nameTable.length, 4);
  let stringOffset = 0;
  records.forEach((record, index) => {
    const at = 6 + 12 * index;
    nameTable.writeUInt16BE(3, at); // Windows platform, Unicode BMP, US English
    nameTable.writeUInt16BE(1, at + 2);
    nameTable.writeUInt16BE(0x409, at + 4);
    nameTable.writeUInt16BE(record.nameId, at + 6);
    nameTable.writeUInt16BE(record.value.length, at + 8);
    nameTable.writeUInt16BE(stringOffset, at + 10);
    stringOffset += record.value.length;
  });
  const name = Buffer.concat([nameTable, ...records.map((record) => record.value)]);
  const tableDirectory = Buffer.alloc(28);
  tableDirectory.writeUInt32BE(0x00010000, 0);
  tableDirectory.writeUInt16BE(1, 4);
  tableDirectory.write("name", 12, "latin1");
  tableDirectory.writeUInt32BE(tableDirectory.length, 20);
  tableDirectory.writeUInt32BE(name.length, 24);

  const font = `/AAAAAA+${options.fontName}`;
  const objects: (string | { dictionary: string; data: Buffer })[] = [
    `<< /Title (Synthetic) /Author <${utf16(`\ufeff${options.author}`).toString("hex")}> >>`,
    "<< /Type /Catalog /Pages 3 0 R /Lang (en) >>",
    "<< /Type /Pages /Kids [4 0 R] /Count 1 /Resources << /Font << /F1 6 0 R >> >> >>",
    "<< /Type /Page /Parent 3 0 R /MediaBox [0 0 200 200] /Contents 5 0 R /Annots [10 0 R] >>",
    { dictionary: "<< /Filter /FlateDecode >>", data: deflateSync(content) },
    `<< /Type /Font /Subtype /Type0 /BaseFont ${font} /Encoding /Identity-H /DescendantFonts [7 0 R] /ToUnicode 8 0 R >>`,
    `<< /Type /Font /Subtype /CIDFontType2 /BaseFont ${font} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor 9 0 R >>`,
    { dictionary: "<< >>", data: Buffer.from(toUnicode, "latin1") },
    `<< /Type /FontDescriptor /FontName ${font} /Flags 32 /FontFile2 11 0 R >>`,
    `<< /Type /Annot /Subtype /Link /Rect [0 0 10 10] /A << /S /URI /URI (${options.uri}) >> >>`,
    { dictionary: "<< /Filter /FlateDecode >>", data: deflateSync(Buffer.concat([tableDirectory, name])) },
  ];
  const chunks: Buffer[] = [Buffer.from("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n", "latin1")];
  const offsets: number[] = [];
  let size = chunks.reduce((total, chunk) => total + chunk.length, 0);
  objects.forEach((object, index) => {
    offsets.push(size);
    const parts =
      typeof object === "string"
        ? [Buffer.from(`${index + 1} 0 obj\n${object}\nendobj\n`, "latin1")]
        : [
            Buffer.from(`${index + 1} 0 obj\n${object.dictionary.replace(/>>$/, `/Length ${object.data.length} >>`)}\nstream\n`, "latin1"),
            object.data,
            Buffer.from("\nendstream\nendobj\n", "latin1"),
          ];
    for (const part of parts) {
      chunks.push(part);
      size += part.length;
    }
  });
  const xref = [
    `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`,
    ...offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`),
    `trailer\n<< /Size ${objects.length + 1} /Root 2 0 R /Info 1 0 R >>\nstartxref\n${size}\n%%EOF\n`,
  ].join("");
  return Buffer.concat([...chunks, Buffer.from(xref, "latin1")]);
}

test.describe("CMP-12 committed PDF documents", () => {
  test("every font a committed PDF names or embeds is on the OFL allowlist @p0", async ({}, testInfo) => {
    const pdfs = committedPdfs();
    const summary = pdfs.map(({ file, content }) => {
      const families = [...new Set(content.fontNames.map(({ name }) => fontFamily(name)))].sort();
      return `${file} (${content.pageCount} pages; fonts: ${families.join(", ") || "none"})`;
    });
    testInfo.annotations.push({ type: "info", description: `${pdfs.length} committable PDF(s): ${summary.join("; ") || "none"}` });
    const findings = pdfs.flatMap(({ file, content }) => [
      ...content.problems.map((problem) => `${file}: cannot be fully read — ${problem}`),
      ...pdfFontFindings(file, content),
    ]);
    expect(findings).toEqual([]);
  });

  test("no workplace references, local paths or account name in committed PDFs (text, metadata, font names) @p0", async ({}, testInfo) => {
    const workplace = workplaceRules();
    const { everywhere, outsideTests, account } = localPathRules();
    const pdfs = committedPdfs();
    const lines = pdfs.reduce((total, { content }) => total + content.texts.reduce((sum, { text }) => sum + text.split("\n").length, 0), 0);
    testInfo.annotations.push({
      type: "info",
      description: `${pdfs.length} committable PDF(s), ${lines} lines of page text, strings, metadata and font name records; ${WORKPLACE_DENYLIST.length} workplace markers from the local list (${WORKPLACE_DENYLIST.length ? "present" : "missing"}); registry-mirror rule ${workplace.registryHost ? "active" : "not needed"}; account-name rule ${account ? "active" : "not applicable"}`,
    });
    // PDFs are documents, not test sources: every local-path rule applies.
    const rules = [...workplace.rules, ...everywhere, ...outsideTests];
    const findings = pdfs.flatMap(({ file, content }) => [
      ...content.problems.map((problem) => `${file}: cannot be fully read — ${problem}`),
      ...pdfTextFindings(file, content, rules),
    ]);
    expect(findings).toEqual([]);
  });

  test("positive control: the reader sees split runs, document strings, links and font name records @p0", () => {
    const marker = { name: "planted marker", pattern: /planted-marker/ };
    const options = {
      runs: ["Notes in D:", "\\work\\notes"],
      author: "planted-marker author",
      uri: "https://example.com/planted-marker",
      fontName: "PlantedSans-Regular",
      copyright: "Copyright planted-marker",
    };
    const content = readPdf(syntheticPdf(options));
    expect(content.problems).toEqual([]);
    expect(content.pageCount).toBe(1);
    // The runs are drawn right to left and the drive path is split between them.
    expect(content.texts).toContainEqual({ where: "page 1", text: "Notes in D:\\work\\notes" });
    expect(pdfTextFindings("synthetic.pdf", content, [marker, ...localPathRules().outsideTests]).sort()).toEqual(
      [
        "synthetic.pdf /Author in object 1 (planted marker)",
        "synthetic.pdf /URI in object 10 (planted marker)",
        "synthetic.pdf font PlantedSans-Regular name record 0 (planted marker)",
        "synthetic.pdf page 1 (Windows drive path)",
      ].sort(),
    );
    expect(pdfFontFindings("synthetic.pdf", content)).toEqual([
      "synthetic.pdf object 6 /BaseFont: font PlantedSans-Regular is not on the OFL allowlist",
    ]);
    expect(pdfFontFindings("synthetic.pdf", readPdf(syntheticPdf({ ...options, fontName: "BeVietnamPro-Regular" })))).toEqual([]);

    // Fail closed: text the reader cannot decode, and files it cannot read, are problems.
    expect(readPdf(syntheticPdf({ ...options, unmappedGlyph: true })).problems).toEqual([
      "page 1: 1 glyph code(s) in font PlantedSans-Regular have no Unicode mapping, so their text cannot be checked",
    ]);
    expect(readPdf(Buffer.from("plain text")).problems).toEqual(["not a PDF file"]);
  });
});

test.describe("CMP-03 secrets", () => {
  test("no secrets in committable files @p0", () => {
    const rules = [
      { name: "private key", pattern: /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/ },
      { name: "GitHub token", pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{40,})\b/ },
      { name: "API secret key", pattern: /\bsk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{20,}/ },
      { name: "Slack token", pattern: /\bxox[abpr]-[A-Za-z0-9-]{10,}/ },
      { name: "AWS access key", pattern: /\bAKIA[0-9A-Z]{16}\b/ },
      { name: "Google API key", pattern: /\bAIza[0-9A-Za-z_-]{35}\b/ },
      { name: "JSON web token", pattern: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/ },
      {
        name: "credentials in a connection URL",
        pattern: /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp):\/\/[^\s:@/]+:(?!password@|pass@|secret@|<)[^\s@/]+@/i,
      },
      {
        name: "secret assignment with a value",
        pattern:
          /^\s*(?:export\s+)?(?:[A-Z0-9_]*SECRET|[A-Z0-9_]*TOKEN|[A-Z0-9_]*API_KEY|[A-Z0-9_]*PASSWORD)\s*=\s*["']?(?!replace-with|your-|<)[^\s"'#]{12,}/,
      },
    ];
    const findings = scanFiles(rules, (file) => !isPatternSource(file));
    expect(formatFindings(findings)).toEqual([]);
  });

  test(".gitignore keeps env files, local data and build output out of the repository @p0", () => {
    const rules = parseGitignore(readFileSync(path.join(PROJECT_ROOT, ".gitignore"), "utf8"));
    const mustIgnore: [string, boolean][] = [
      [".env", false],
      [".env.local", false],
      [".env.production.local", false],
      [".data", true],
      [".next", true],
      [".next-e2e", true],
      [".agent-locks", true],
      ["test-results", true],
      ["playwright-report", true],
      ["node_modules", true],
    ];
    const notIgnored = mustIgnore.filter(([file, isDirectory]) => !isIgnored(file, isDirectory, rules));
    expect(notIgnored.map(([file]) => file)).toEqual([]);
    expect(isIgnored(".env.example", false, rules), ".env.example stays tracked").toBe(false);
  });

  test(".env.example holds placeholders only @p0", () => {
    const text = readFileSync(path.join(PROJECT_ROOT, ".env.example"), "utf8");
    const filled = text
      .split(/\r?\n/)
      .map((line) => /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line))
      .filter((match): match is RegExpExecArray => match !== null)
      .filter(([, key]) => /SECRET|TOKEN|PASSWORD|API_KEY|DATABASE_URL/.test(key ?? ""))
      .filter(([, , value]) => (value ?? "").trim() !== "" && !(value ?? "").startsWith("replace-with"))
      .map(([, key]) => key);
    expect(filled, "secret-like keys with a value in .env.example").toEqual([]);
  });
});

test.describe("CMP-07 test data", () => {
  test("e-mail addresses use reserved example domains only @p0", () => {
    const email = /[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})/g;
    const allowed = /(?:^|\.)(?:example\.(?:com|org|net)|example|test|invalid|localhost)$/i;
    const rule = {
      name: "e-mail address outside reserved example domains",
      pattern: {
        test: (line: string) => [...line.matchAll(email)].some((match) => !allowed.test(match[1] ?? "")),
      },
    };
    const findings = scanFiles([rule], (file) => file.path !== "package-lock.json");
    expect(formatFindings(findings)).toEqual([]);
  });
});

test.describe("CMP-08 machine configuration", () => {
  test("no admin, system-changing or global-install commands @p0", () => {
    const rules = [
      { name: "elevation", pattern: /\brunas\b|-Verb\s+RunAs|\bsudo\s/i },
      { name: "execution policy", pattern: /Set-ExecutionPolicy/i },
      { name: "network / firewall configuration", pattern: /\bnetsh\b|New-NetFirewallRule|\bportproxy\b/i },
      { name: "registry / environment change", pattern: /\breg\s+add\b|\bsetx\b/i },
      { name: "global npm install", pattern: /\bnpm\s+(?:i|install|add)\b[^\n]*\s(?:-g|--global)\b/i },
      { name: "system package manager", pattern: /\b(?:winget|choco)\s+install\b/i },
      { name: "containers / WSL", pattern: /\bdocker\s+(?:run|compose|build)\b|\bwsl\s+--install\b/i },
    ];
    const findings = scanFiles(
      rules,
      (file) => !isPatternSource(file) && !RULE_DOCUMENTS.has(file.path) && file.path !== "package-lock.json",
    );
    expect(formatFindings(findings)).toEqual([]);
  });
});
