import { inflateSync, constants as zlibConstants } from "node:zlib";

/**
 * Minimal, dependency-free PDF reader for the compliance audit of committed PDFs (TEST_PLAN
 * CMP-12). It collects what a reader can see or copy and what the file stores as text:
 * - the text of every page, decoded through the fonts' ToUnicode maps, with lines rebuilt from the
 *   glyph positions (Chromium starts a new text object whenever it switches between the subset
 *   files of a web font, often in the middle of a word);
 * - every string in the document's objects (document info, outline, structure tree with alt texts,
 *   links, named destinations), marked-content strings in page content, and XMP metadata;
 * - the fonts: every name the file gives them and the name records of the embedded TrueType and
 *   OpenType programs.
 * It reads the structure Chromium (Skia) prints, plus object streams. Images are never decoded.
 * Whatever it cannot read is listed in `problems`, so an audit fails closed instead of passing on
 * content it never saw.
 */

export interface PdfText {
  /** Where the text comes from, e.g. `page 3`, `/Title in object 1`, `font X name record 0`. */
  where: string;
  /** Lines separated by `\n`. */
  text: string;
}

export interface PdfFontName {
  where: string;
  /** Font name without the subset tag, e.g. `BeVietnamPro-Bold`. */
  name: string;
}

export interface PdfContent {
  pageCount: number;
  texts: PdfText[];
  fontNames: PdfFontName[];
  /** Parts of the file the reader could not read; an audit must treat them as failures. */
  problems: string[];
}

interface PdfObject {
  id: number;
  /** The object's value as latin1 text; for a stream object, its dictionary. */
  value: string;
  /** The raw (still encoded) stream data, or `null`. */
  stream: Buffer | null;
}

type Matrix = readonly [number, number, number, number, number, number];
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** `a × b` in the PDF convention (row vector × matrix). */
function multiply(a: Matrix, b: Matrix): Matrix {
  return [
    a[0] * b[0] + a[1] * b[2],
    a[0] * b[1] + a[1] * b[3],
    a[2] * b[0] + a[3] * b[2],
    a[2] * b[1] + a[3] * b[3],
    a[4] * b[0] + a[5] * b[2] + b[4],
    a[4] * b[1] + a[5] * b[3] + b[5],
  ];
}

const WHITESPACE = " \t\r\n\f\0";
const DELIMITERS = "()<>[]{}/%";
const isWhitespace = (char: string | undefined) =>
  char !== undefined && char !== "" && WHITESPACE.includes(char);
const isRegular = (char: string | undefined) =>
  char !== undefined && char !== "" && !WHITESPACE.includes(char) && !DELIMITERS.includes(char);

function skipSpace(text: string, index: number): number {
  let i = index;
  while (i < text.length) {
    if (isWhitespace(text[i])) i += 1;
    else if (text[i] === "%") {
      while (i < text.length && text[i] !== "\n" && text[i] !== "\r") i += 1;
    } else break;
  }
  return i;
}

function endOfName(text: string, index: number): number {
  let i = index;
  while (i < text.length && isRegular(text[i])) i += 1;
  return i;
}

/** Decodes `#xx` escapes in a PDF name (without its leading slash). */
const decodeName = (name: string) =>
  name.replace(/#([0-9A-Fa-f]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));

const ESCAPES: Record<string, string> = {
  n: "\n",
  r: "\r",
  t: "\t",
  b: "\b",
  f: "\f",
  "(": "(",
  ")": ")",
  "\\": "\\",
};

/** A literal `(…)` or hex `<…>` string starting at `index`: its bytes as latin1 text. */
function readString(text: string, index: number): { bytes: string; end: number } | null {
  if (text[index] === "(") {
    let bytes = "";
    let depth = 1;
    let i = index + 1;
    while (i < text.length) {
      const char = text[i] ?? "";
      if (char === "\\") {
        const next = text[i + 1] ?? "";
        const octal = /^[0-7]{1,3}/.exec(text.slice(i + 1, i + 4));
        if (next in ESCAPES) {
          bytes += ESCAPES[next];
          i += 2;
        } else if (octal) {
          bytes += String.fromCharCode(parseInt(octal[0], 8) & 0xff);
          i += 1 + octal[0].length;
        } else if (next === "\r" || next === "\n") {
          i += next === "\r" && text[i + 2] === "\n" ? 3 : 2;
        } else {
          i += 1;
        }
        continue;
      }
      if (char === "(") depth += 1;
      if (char === ")" && --depth === 0) return { bytes, end: i + 1 };
      bytes += char;
      i += 1;
    }
    return { bytes, end: i };
  }
  if (text[index] === "<" && text[index + 1] !== "<") {
    const close = text.indexOf(">", index);
    if (close < 0) return null;
    let hex = text.slice(index + 1, close).replace(/[^0-9A-Fa-f]/g, "");
    if (hex.length % 2) hex += "0";
    let bytes = "";
    for (let k = 0; k < hex.length; k += 2)
      bytes += String.fromCharCode(parseInt(hex.slice(k, k + 2), 16));
    return { bytes, end: close + 1 };
  }
  return null;
}

/** A PDF text string: UTF-16BE or UTF-8 with a byte order mark, otherwise PDFDocEncoding (≈ latin1). */
function textString(bytes: string): string {
  if (bytes.startsWith("\xfe\xff")) {
    let text = "";
    for (let k = 2; k + 1 < bytes.length; k += 2)
      text += String.fromCharCode((bytes.charCodeAt(k) << 8) | bytes.charCodeAt(k + 1));
    return text;
  }
  if (bytes.startsWith("\xef\xbb\xbf"))
    return Buffer.from(bytes.slice(3), "latin1").toString("utf8");
  return bytes;
}

/** Index just after the PDF value (dictionary, array, string, name, number or reference) at `index`. */
function skipValue(text: string, index: number): number {
  const char = text[index];
  if (char === undefined) return index;
  if (text.startsWith("<<", index)) {
    let i = index + 2;
    while (i < text.length) {
      i = skipSpace(text, i);
      if (text.startsWith(">>", i)) return i + 2;
      const next = text[i] === "/" ? endOfName(text, i + 1) : skipValue(text, i);
      i = next > i ? next : i + 1;
    }
    return i;
  }
  if (char === "[") {
    let i = index + 1;
    while (i < text.length) {
      i = skipSpace(text, i);
      if (text[i] === "]") return i + 1;
      const next = skipValue(text, i);
      i = next > i ? next : i + 1;
    }
    return i;
  }
  if (char === "(" || char === "<") return readString(text, index)?.end ?? index + 1;
  if (char === "/") return endOfName(text, index + 1);
  const reference = /^\d+\s+\d+\s+R(?![^\s/<>[\]()])/.exec(text.slice(index, index + 32));
  if (reference) return index + reference[0].length;
  const end = endOfName(text, index);
  return end > index ? end : index + 1;
}

/** Top-level entries of the dictionary that starts `text`: key → raw value text. */
function entries(text: string): Map<string, string> {
  const map = new Map<string, string>();
  let i = skipSpace(text, 0);
  if (!text.startsWith("<<", i)) return map;
  i += 2;
  while (i < text.length) {
    i = skipSpace(text, i);
    if (text.startsWith(">>", i) || i >= text.length) break;
    if (text[i] !== "/") {
      i = Math.max(skipValue(text, i), i + 1);
      continue;
    }
    const keyEnd = endOfName(text, i + 1);
    const valueStart = skipSpace(text, keyEnd);
    const valueEnd = skipValue(text, valueStart);
    map.set(decodeName(text.slice(i + 1, keyEnd)), text.slice(valueStart, valueEnd));
    i = Math.max(valueEnd, valueStart + 1);
  }
  return map;
}

const referenceId = (value: string | undefined) => {
  const match = value ? /^(\d+)\s+\d+\s+R$/.exec(value.trim()) : null;
  return match ? Number(match[1]) : null;
};
const nameOf = (value: string | undefined) => {
  const match = value ? /^\/(\S+)$/.exec(value.trim()) : null;
  return match ? decodeName(match[1] ?? "") : null;
};
/** Font names of embedded subsets start with a six-letter tag, e.g. `ABCDEF+`. */
const withoutSubsetTag = (name: string) => name.replace(/^[A-Z]{6}\+/, "");
const numbers = (value: string | undefined) =>
  (value ?? "").match(/[+-]?(?:\d+\.?\d*|\.\d+)/g)?.map(Number) ?? [];

/** Every string in an object's text, with the dictionary key just before it (if any). */
function stringsIn(text: string): { key: string; value: string }[] {
  const found: { key: string; value: string }[] = [];
  let i = 0;
  while (i < text.length) {
    const char = text[i];
    if (char === "<" && text[i + 1] === "<") {
      i += 2;
    } else if (char === "(" || char === "<") {
      const string = readString(text, i);
      if (!string) break;
      const key = /\/([^\s/<>[\]()]+)\s*$/.exec(text.slice(Math.max(0, i - 64), i))?.[1] ?? "";
      found.push({ key: decodeName(key), value: textString(string.bytes) });
      i = string.end;
    } else {
      i += 1;
    }
  }
  return found;
}

class PdfReader {
  readonly objects = new Map<number, PdfObject>();
  readonly problems: string[] = [];
  readonly texts: PdfText[] = [];
  readonly fontNames: PdfFontName[] = [];
  private readonly decoded = new Map<number, Buffer | null>();
  private readonly fonts = new Map<number, FontDecoder>();

  constructor(private readonly buffer: Buffer) {}

  read(): PdfContent {
    const raw = this.buffer.toString("latin1");
    if (!raw.startsWith("%PDF-")) return this.result(0, ["not a PDF file"]);
    this.readObjects(raw);
    this.expandObjectStreams();
    const trailer = raw.slice(raw.lastIndexOf("trailer"));
    if (
      /\/Encrypt\b/.test(trailer) ||
      [...this.objects.values()].some(
        (o) => /\/Encrypt\b/.test(o.value) && /\/Type\s*\/XRef\b/.test(o.value),
      )
    ) {
      return this.result(0, ["the PDF is encrypted: its strings and streams cannot be read"]);
    }
    for (const object of this.objects.values()) this.readObject(object);
    return this.result(this.readPages(), []);
  }

  private result(pageCount: number, problems: string[]): PdfContent {
    return {
      pageCount,
      texts: this.texts,
      fontNames: this.fontNames,
      problems: [...this.problems, ...problems],
    };
  }

  private readObjects(raw: string): void {
    const header = /(\d+)\s+\d+\s+obj\b/g;
    for (let match = header.exec(raw); match; match = header.exec(raw)) {
      const id = Number(match[1]);
      if (this.objects.has(id)) {
        this.problems.push(
          `object ${id} is defined twice (incremental update): superseded objects are not read — save the PDF again without incremental updates`,
        );
      }
      // Parse the value rather than search for `endobj`, which may occur inside a string.
      const valueStart = skipSpace(raw, match.index + match[0].length);
      const valueEnd = skipValue(raw, valueStart);
      const after = skipSpace(raw, valueEnd);
      const keyword = /^stream(?:\r\n|\n|\r)/.exec(raw.slice(after, after + 8));
      if (!keyword) {
        if (!raw.startsWith("endobj", after)) this.problems.push(`object ${id} cannot be parsed`);
        this.objects.set(id, { id, value: raw.slice(valueStart, valueEnd), stream: null });
        header.lastIndex = Math.max(after, valueStart + 1);
        continue;
      }
      const dictionary = raw.slice(valueStart, valueEnd);
      const dataStart = after + keyword[0].length;
      const length = entries(dictionary).get("Length")?.trim() ?? "";
      let dataEnd = /^\d+$/.test(length) ? dataStart + Number(length) : -1;
      if (dataEnd < 0 || !/^\s*endstream/.test(raw.slice(dataEnd, dataEnd + 16))) {
        dataEnd = raw.indexOf("endstream", dataStart);
        if (dataEnd < 0) {
          this.problems.push(`object ${id}: stream without an end`);
          return;
        }
        if (raw[dataEnd - 1] === "\n") dataEnd -= 1;
        if (raw[dataEnd - 1] === "\r") dataEnd -= 1;
      }
      this.objects.set(id, {
        id,
        value: dictionary,
        stream: this.buffer.subarray(dataStart, dataEnd),
      });
      const close = raw.indexOf("endobj", dataEnd);
      header.lastIndex = close < 0 ? raw.length : close + "endobj".length;
    }
  }

  private expandObjectStreams(): void {
    for (const container of [...this.objects.values()]) {
      const dictionary = entries(container.value);
      if (dictionary.get("Type") !== "/ObjStm") continue;
      const data = this.decode(container);
      if (!data) continue;
      const count = numbers(dictionary.get("N"))[0] ?? 0;
      const first = numbers(dictionary.get("First"))[0] ?? 0;
      const text = data.toString("latin1");
      const header = numbers(text.slice(0, first));
      for (let k = 0; k < count; k += 1) {
        const id = header[2 * k];
        const offset = header[2 * k + 1];
        const next = k + 1 < count ? header[2 * k + 3] : text.length - first;
        if (id === undefined || offset === undefined || next === undefined) {
          this.problems.push(`object stream ${container.id} has a malformed header`);
          break;
        }
        if (this.objects.has(id))
          this.problems.push(
            `object ${id} is defined twice (incremental update): superseded objects are not read`,
          );
        this.objects.set(id, { id, value: text.slice(first + offset, first + next), stream: null });
      }
    }
  }

  /** The decoded data of a stream (Flate or unfiltered); `null` with a problem otherwise. */
  private decode(object: PdfObject): Buffer | null {
    if (this.decoded.has(object.id)) return this.decoded.get(object.id) ?? null;
    let data: Buffer | null = null;
    if (object.stream) {
      const dictionary = entries(object.value);
      const filters = [...(dictionary.get("Filter") ?? "").matchAll(/\/([^\s/[\]<>()]+)/g)].map(
        (match) => match[1],
      );
      if (filters.length === 0) {
        data = object.stream;
      } else if (filters.length === 1 && (filters[0] === "FlateDecode" || filters[0] === "Fl")) {
        if (/\/Predictor\s+(?:[2-9]|1\d)\b/.test(dictionary.get("DecodeParms") ?? "")) {
          this.problems.push(`object ${object.id}: Flate predictors are not supported`);
        } else {
          data = inflate(object.stream);
          if (!data) this.problems.push(`object ${object.id}: the Flate stream cannot be inflated`);
        }
      } else {
        this.problems.push(`object ${object.id}: unsupported stream filter ${filters.join(" + ")}`);
      }
    }
    this.decoded.set(object.id, data);
    return data;
  }

  private resolve(value: string | undefined): string | undefined {
    const id = referenceId(value);
    return id === null ? value : this.objects.get(id)?.value;
  }

  /** Strings, font names, font name records, XMP metadata and embedded files of one object. */
  private readObject(object: PdfObject): void {
    for (const { key, value } of stringsIn(object.value)) {
      // File identifiers are random bytes, not text.
      if (key !== "ID")
        this.texts.push({
          where: key ? `/${key} in object ${object.id}` : `string in object ${object.id}`,
          text: value,
        });
    }
    const dictionary = entries(object.value);
    const type = dictionary.get("Type");
    if (type === "/Font") {
      const baseFont = nameOf(dictionary.get("BaseFont"));
      if (baseFont) {
        this.fontNames.push({
          where: `object ${object.id} /BaseFont`,
          name: withoutSubsetTag(baseFont),
        });
      } else if (!dictionary.has("FontDescriptor")) {
        this.problems.push(
          `object ${object.id}: a font without a name — its origin cannot be checked`,
        );
      }
    } else if (type === "/FontDescriptor") {
      this.readFontDescriptor(object.id, dictionary);
    } else if (type === "/Metadata" && object.stream) {
      const data = this.decode(object);
      if (data)
        this.texts.push({
          where: `XMP metadata (object ${object.id})`,
          text: data.toString("utf8"),
        });
    }
    if (type === "/EmbeddedFile" || dictionary.has("EF") || dictionary.has("EmbeddedFiles")) {
      this.problems.push(`object ${object.id}: embedded files are not read`);
    }
  }

  private readFontDescriptor(id: number, dictionary: Map<string, string>): void {
    const fontName = nameOf(dictionary.get("FontName"));
    const label = fontName ? withoutSubsetTag(fontName) : `object ${id}`;
    if (fontName) this.fontNames.push({ where: `object ${id} /FontName`, name: label });
    else this.problems.push(`object ${id}: a font descriptor without a name`);
    for (const key of ["FontFile", "FontFile2", "FontFile3"]) {
      const programId = referenceId(dictionary.get(key));
      if (programId === null) continue;
      const program = this.objects.get(programId);
      const subtype = program ? nameOf(entries(program.value).get("Subtype")) : null;
      if (!program || key === "FontFile" || (key === "FontFile3" && subtype !== "OpenType")) {
        this.problems.push(
          `font ${label}: the embedded ${subtype ?? key} program has no name table to read`,
        );
        continue;
      }
      const data = this.decode(program);
      if (!data) continue;
      const records = nameRecords(data);
      if (!records) {
        this.problems.push(
          `font ${label}: the embedded program is not a readable TrueType/OpenType font`,
        );
        continue;
      }
      for (const record of records) {
        this.texts.push({
          where: `font ${label} name record ${record.nameId}`,
          text: record.value,
        });
        if (record.nameId === 6)
          this.fontNames.push({ where: `font ${label} PostScript name`, name: record.value });
      }
    }
  }

  private readPages(): number {
    const catalog = [...this.objects.values()].find(
      (object) => entries(object.value).get("Type") === "/Catalog",
    );
    const root = referenceId(catalog ? entries(catalog.value).get("Pages") : undefined);
    if (root === null) {
      this.problems.push("no document catalog with a page tree");
      return 0;
    }
    const pages: { id: number; resources: string | undefined }[] = [];
    const visit = (id: number, inherited: string | undefined, depth: number) => {
      const node = this.objects.get(id);
      if (!node || depth > 64) return;
      const dictionary = entries(node.value);
      const resources = dictionary.get("Resources") ?? inherited;
      if (dictionary.get("Type") === "/Pages") {
        for (const kid of (dictionary.get("Kids") ?? "").matchAll(/(\d+)\s+\d+\s+R/g))
          visit(Number(kid[1]), resources, depth + 1);
      } else {
        pages.push({ id, resources });
      }
    };
    visit(root, undefined, 0);
    if (pages.length === 0) this.problems.push("no pages found");
    pages.forEach((page, index) => this.readPageText(page.id, page.resources, index + 1));
    return pages.length;
  }

  /** The content streams a `/Contents` value names: one stream, an array, or an indirect array. */
  private contentStreams(value: string | undefined, nested = false): PdfObject[] {
    const streams: PdfObject[] = [];
    for (const match of (value ?? "").matchAll(/(\d+)\s+\d+\s+R/g)) {
      const object = this.objects.get(Number(match[1]));
      if (object?.stream) streams.push(object);
      else if (object && !nested) streams.push(...this.contentStreams(object.value, true));
      else this.problems.push(`content stream ${match[1]} is missing`);
    }
    return streams;
  }

  private readPageText(pageId: number, resources: string | undefined, pageNumber: number): void {
    const page = entries(this.objects.get(pageId)?.value ?? "");
    const content = this.contentStreams(page.get("Contents"))
      .map((object) => this.decode(object)?.toString("latin1") ?? "")
      .join("\n");
    const state: PageState = { pieces: [], marked: [], unmapped: new Map(), forms: new Set() };
    this.interpret(content, this.resolve(resources), IDENTITY, state, 0);
    const where = `page ${pageNumber}`;
    const { joined, spaced } = linesOf(state.pieces);
    if (joined) this.texts.push({ where, text: joined });
    if (spaced !== joined) this.texts.push({ where, text: spaced });
    if (state.marked.length)
      this.texts.push({ where: `${where} marked content`, text: state.marked.join("\n") });
    for (const [font, count] of state.unmapped) {
      this.problems.push(
        `${where}: ${count} glyph code(s) in font ${font} have no Unicode mapping, so their text cannot be checked`,
      );
    }
  }

  /** Runs a content stream and records where each piece of text lands on the page. */
  private interpret(
    content: string,
    resources: string | undefined,
    startCtm: Matrix,
    state: PageState,
    depth: number,
  ): void {
    const resourceEntries = entries(resources ?? "");
    const fonts = namedReferences(this.resolve(resourceEntries.get("Font")));
    const xObjects = namedReferences(this.resolve(resourceEntries.get("XObject")));
    const stack: Operand[] = [];
    const ctmStack: Matrix[] = [];
    let ctm = startCtm;
    let tm: Matrix = IDENTITY;
    let tlm: Matrix = IDENTITY;
    let leading = 0;
    let font: FontDecoder | null = null;
    let spaceBefore = true;
    const moveText = (tx: number, ty: number) => {
      tlm = multiply([1, 0, 0, 1, tx, ty], tlm);
      tm = tlm;
    };
    const show = (bytes: string) => {
      const text = font ? font.decode(bytes, state.unmapped) : textString(bytes);
      if (!text) return;
      state.pieces.push({
        x: tm[4] * ctm[0] + tm[5] * ctm[2] + ctm[4],
        y: tm[4] * ctm[1] + tm[5] * ctm[3] + ctm[5],
        text,
        spaceBefore,
        order: state.pieces.length,
      });
      spaceBefore = false;
    };
    const number = (index: number) => {
      const operand = stack[index];
      return operand && operand.kind === "number" ? operand.value : 0;
    };
    const matrixOperand = (): Matrix => [
      number(0),
      number(1),
      number(2),
      number(3),
      number(4),
      number(5),
    ];
    const last = () => stack[stack.length - 1];

    let i = 0;
    while (i < content.length) {
      const char = content[i];
      if (isWhitespace(char)) {
        i += 1;
      } else if (char === "%") {
        i = skipSpace(content, i);
      } else if (char === "(" || (char === "<" && content[i + 1] !== "<")) {
        const string = readString(content, i);
        if (!string) break;
        stack.push({ kind: "string", bytes: string.bytes });
        i = string.end;
      } else if (content.startsWith("<<", i) || content.startsWith(">>", i)) {
        i += 2;
      } else if (char === "[") {
        stack.push({ kind: "mark" });
        i += 1;
      } else if (char === "]") {
        const items: Operand[] = [];
        for (let item = stack.pop(); item && item.kind !== "mark"; item = stack.pop())
          items.unshift(item);
        stack.push({ kind: "array", items });
        i += 1;
      } else if (char === "/") {
        const end = endOfName(content, i + 1);
        stack.push({ kind: "name", value: decodeName(content.slice(i + 1, end)) });
        i = end;
      } else if (char === "{" || char === "}" || char === ")" || char === ">") {
        i += 1;
      } else {
        const end = endOfName(content, i);
        const token = content.slice(i, end);
        i = end;
        if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(token)) {
          stack.push({ kind: "number", value: Number(token) });
          continue;
        }
        switch (token) {
          case "q":
            ctmStack.push(ctm);
            break;
          case "Q":
            ctm = ctmStack.pop() ?? ctm;
            break;
          case "cm":
            ctm = multiply(matrixOperand(), ctm);
            break;
          case "BT":
            tm = IDENTITY;
            tlm = IDENTITY;
            spaceBefore = true;
            break;
          case "Tf": {
            const name = stack[0];
            const fontName = name && name.kind === "name" ? name.value : "?";
            const id = fonts.get(fontName);
            // Text in a font the page does not define cannot be decoded: count it as unreadable.
            font =
              id !== undefined && this.objects.has(id)
                ? this.fontDecoder(id)
                : new FontDecoder(`/${fontName} (not defined)`, 1, null, true);
            break;
          }
          case "TL":
            leading = number(0);
            break;
          case "Tm":
            tm = matrixOperand();
            tlm = tm;
            spaceBefore = true;
            break;
          case "Td":
            moveText(number(0), number(1));
            break;
          case "TD":
            leading = -number(1);
            moveText(number(0), number(1));
            break;
          case "T*":
            moveText(0, -leading);
            break;
          case "Tj":
          case "'":
          case '"': {
            if (token !== "Tj") moveText(0, -leading);
            const operand = last();
            if (operand && operand.kind === "string") show(operand.bytes);
            break;
          }
          case "TJ": {
            const operand = last();
            for (const item of operand && operand.kind === "array" ? operand.items : []) {
              if (item.kind === "string") show(item.bytes);
              else if (item.kind === "number" && item.value < -200) spaceBefore = true;
            }
            break;
          }
          case "BDC":
          case "DP":
            for (const operand of stack) {
              if (operand.kind === "string") state.marked.push(textString(operand.bytes));
            }
            break;
          case "Do": {
            const name = last();
            const id = name && name.kind === "name" ? xObjects.get(name.value) : undefined;
            const form = id === undefined ? undefined : this.objects.get(id);
            if (id === undefined || !form || state.forms.has(id) || depth > 16) break;
            const dictionary = entries(form.value);
            if (dictionary.get("Subtype") !== "/Form") break;
            const formContent = this.decode(form);
            if (!formContent) break;
            state.forms.add(id);
            const matrix = numbers(dictionary.get("Matrix"));
            const formMatrix: Matrix =
              matrix.length === 6
                ? [
                    matrix[0] ?? 1,
                    matrix[1] ?? 0,
                    matrix[2] ?? 0,
                    matrix[3] ?? 1,
                    matrix[4] ?? 0,
                    matrix[5] ?? 0,
                  ]
                : IDENTITY;
            this.interpret(
              formContent.toString("latin1"),
              this.resolve(dictionary.get("Resources")) ?? resources,
              multiply(formMatrix, ctm),
              state,
              depth + 1,
            );
            state.forms.delete(id);
            break;
          }
          case "BI": {
            // Inline image: skip its binary data up to the closing EI.
            const data = /\sID\s/.exec(content.slice(i));
            const close = data
              ? /\sEI(?=\s|$)/.exec(content.slice(i + data.index + data[0].length))
              : null;
            i =
              data && close
                ? i + data.index + data[0].length + close.index + close[0].length
                : content.length;
            break;
          }
          default:
            break;
        }
        stack.length = 0;
      }
    }
  }

  private fontDecoder(id: number): FontDecoder {
    const cached = this.fonts.get(id);
    if (cached) return cached;
    const dictionary = entries(this.objects.get(id)?.value ?? "");
    const label = withoutSubsetTag(nameOf(dictionary.get("BaseFont")) ?? `object ${id}`);
    const composite = dictionary.get("Subtype") === "/Type0";
    const toUnicodeId = referenceId(dictionary.get("ToUnicode"));
    const toUnicodeObject = toUnicodeId === null ? undefined : this.objects.get(toUnicodeId);
    const cmap = toUnicodeObject ? this.decode(toUnicodeObject) : null;
    let decoder: FontDecoder;
    if (composite && !/^\/Identity-[HV]$/.test(dictionary.get("Encoding") ?? "")) {
      this.problems.push(
        `font ${label}: the ${dictionary.get("Encoding") ?? "missing"} encoding is not supported, so its text cannot be checked`,
      );
      decoder = new FontDecoder(label, 2, null, true);
    } else {
      decoder = new FontDecoder(
        label,
        composite ? 2 : 1,
        cmap ? parseToUnicode(cmap.toString("latin1")) : null,
        composite,
      );
    }
    this.fonts.set(id, decoder);
    return decoder;
  }
}

type Operand =
  | { kind: "string"; bytes: string }
  | { kind: "array"; items: Operand[] }
  | { kind: "name"; value: string }
  | { kind: "number"; value: number }
  | { kind: "mark" };

interface TextPiece {
  x: number;
  y: number;
  text: string;
  /** The piece starts a new text run (or follows a wide gap), so a reader may see a space before it. */
  spaceBefore: boolean;
  order: number;
}

interface PageState {
  pieces: TextPiece[];
  marked: string[];
  /** Font → glyph codes without a Unicode mapping. */
  unmapped: Map<string, number>;
  forms: Set<number>;
}

class FontDecoder {
  constructor(
    private readonly label: string,
    private readonly codeWidth: 1 | 2,
    private readonly toUnicode: Map<number, string> | null,
    /** Composite fonts address glyphs, so their text is unreadable without a ToUnicode map. */
    private readonly needsMap: boolean,
  ) {}

  decode(bytes: string, unmapped: Map<string, number>): string {
    let text = "";
    let missing = 0;
    for (let k = 0; k + this.codeWidth <= bytes.length; k += this.codeWidth) {
      const code =
        this.codeWidth === 2
          ? (bytes.charCodeAt(k) << 8) | bytes.charCodeAt(k + 1)
          : bytes.charCodeAt(k);
      const mapped = this.toUnicode?.get(code);
      if (mapped !== undefined) text += mapped;
      else if (this.toUnicode || this.needsMap) missing += 1;
      else text += String.fromCharCode(code);
    }
    if (missing) unmapped.set(this.label, (unmapped.get(this.label) ?? 0) + missing);
    return text;
  }
}

function namedReferences(dictionary: string | undefined): Map<string, number> {
  const map = new Map<string, number>();
  for (const [key, value] of entries(dictionary ?? "")) {
    const id = referenceId(value);
    if (id !== null) map.set(key, id);
  }
  return map;
}

function inflate(data: Buffer): Buffer | null {
  try {
    return inflateSync(data);
  } catch {
    // Some writers end a stream without the final block; read what is there.
  }
  try {
    return inflateSync(data, { finishFlush: zlibConstants.Z_SYNC_FLUSH });
  } catch {
    return null;
  }
}

function utf16(hex: string): string {
  let text = "";
  for (let k = 0; k + 3 < hex.length; k += 4)
    text += String.fromCharCode(parseInt(hex.slice(k, k + 4), 16));
  return text;
}

/** The `bfchar` and `bfrange` mappings of a ToUnicode CMap. */
function parseToUnicode(cmap: string): Map<number, string> {
  const map = new Map<number, string>();
  for (const block of cmap.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const pair of (block[1] ?? "").matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]*)>/g)) {
      map.set(parseInt(pair[1] ?? "0", 16), utf16(pair[2] ?? ""));
    }
  }
  for (const block of cmap.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const range of (block[1] ?? "").matchAll(
      /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(?:<([0-9A-Fa-f]+)>|\[([^\]]*)\])/g,
    )) {
      const low = parseInt(range[1] ?? "0", 16);
      const high = Math.min(parseInt(range[2] ?? "0", 16), low + 0xffff);
      if (range[3] !== undefined) {
        const units = (range[3].match(/.{4}/g) ?? []).map((unit) => parseInt(unit, 16));
        for (let code = low; code <= high; code += 1) {
          const shifted = [...units];
          shifted[shifted.length - 1] = (shifted[shifted.length - 1] ?? 0) + (code - low);
          map.set(code, String.fromCharCode(...shifted));
        }
      } else {
        [...(range[4] ?? "").matchAll(/<([0-9A-Fa-f]*)>/g)].forEach((target, k) =>
          map.set(low + k, utf16(target[1] ?? "")),
        );
      }
    }
  }
  return map;
}

/**
 * The page's lines: pieces grouped by baseline (device-space y) and ordered by x, so a word split
 * across text runs is whole again. `joined` concatenates the pieces of a line; `spaced` also puts
 * a space where a new run starts (for writers that position words instead of drawing spaces).
 */
function linesOf(pieces: readonly TextPiece[]): { joined: string; spaced: string } {
  const byLine = [...pieces].sort((a, b) => b.y - a.y || a.order - b.order);
  const lines: TextPiece[][] = [];
  for (const piece of byLine) {
    const line = lines[lines.length - 1];
    const baseline = line?.[0]?.y;
    if (line && baseline !== undefined && Math.abs(baseline - piece.y) <= 0.5) line.push(piece);
    else lines.push([piece]);
  }
  const ordered = lines.map((line) => line.sort((a, b) => a.x - b.x || a.order - b.order));
  return {
    joined: ordered.map((line) => line.map((piece) => piece.text).join("")).join("\n"),
    spaced: ordered
      .map((line) =>
        line.map((piece, k) => (k > 0 && piece.spaceBefore ? " " : "") + piece.text).join(""),
      )
      .join("\n"),
  };
}

/** Name records (`name` table) of a TrueType or OpenType program; `null` if it is not one. */
function nameRecords(font: Buffer): { nameId: number; value: string }[] | null {
  const u16 = (offset: number) =>
    offset >= 0 && offset + 2 <= font.length ? font.readUInt16BE(offset) : null;
  const u32 = (offset: number) =>
    offset >= 0 && offset + 4 <= font.length ? font.readUInt32BE(offset) : null;
  const version = u32(0);
  if (version !== 0x00010000 && version !== 0x4f54544f && version !== 0x74727565) return null;
  const tableCount = u16(4) ?? 0;
  for (let t = 0; t < tableCount; t += 1) {
    const record = 12 + 16 * t;
    if (record + 16 > font.length) return null;
    if (font.toString("latin1", record, record + 4) !== "name") continue;
    const table = u32(record + 8);
    const count = table === null ? null : u16(table + 2);
    const storageOffset = table === null ? null : u16(table + 4);
    if (table === null || count === null || storageOffset === null) return null;
    const records: { nameId: number; value: string }[] = [];
    for (let r = 0; r < count; r += 1) {
      const at = table + 6 + 12 * r;
      const platform = u16(at);
      const nameId = u16(at + 6);
      const length = u16(at + 8);
      const offset = u16(at + 10);
      const start = table + storageOffset + (offset ?? 0);
      if (
        platform === null ||
        nameId === null ||
        length === null ||
        offset === null ||
        start + length > font.length
      )
        return null;
      const bytes = font.subarray(start, start + length);
      let value = "";
      if (platform === 0 || platform === 3) {
        for (let k = 0; k + 1 < bytes.length; k += 2)
          value += String.fromCharCode(bytes.readUInt16BE(k));
      } else {
        value = bytes.toString("latin1");
      }
      records.push({ nameId, value });
    }
    return records;
  }
  return [];
}

/** Reads a PDF for the compliance audit; see the module comment for what it covers. */
export function readPdf(buffer: Buffer): PdfContent {
  return new PdfReader(buffer).read();
}
