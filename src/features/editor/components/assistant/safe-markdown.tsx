import { Fragment, type ReactNode } from "react";

/**
 * Renders the assistant's replies (PROJECT F16): plain text with light Markdown — paragraphs,
 * bullet and numbered lists, `**bold**` and `` `code` ``. Built from React elements only: model
 * output can never inject HTML, and links are shown as their text (no clickable URLs).
 */

type Block = { kind: "p"; lines: string[] } | { kind: "ul" | "ol"; items: string[] };

const BULLET = /^\s*[-*•]\s+(.*)$/;
const NUMBERED = /^\s*\d+[.)]\s+(.*)$/;
const HEADING = /^\s*#{1,6}\s+(.*)$/;

export function parseBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  // Whether the next line may continue the last block (a blank line ends it).
  let open = false;
  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trimEnd();
    if (!line.trim()) {
      open = false;
      continue;
    }
    const bullet = BULLET.exec(line);
    const numbered = bullet ? null : NUMBERED.exec(line);
    const heading = bullet || numbered ? null : HEADING.exec(line);
    const last = open ? blocks.at(-1) : undefined;
    open = true;
    if (bullet || numbered) {
      const kind = bullet ? "ul" : "ol";
      const item = (bullet?.[1] ?? numbered?.[1] ?? "").trim();
      if (last && last.kind !== "p" && last.kind === kind) last.items.push(item);
      else blocks.push({ kind, items: [item] });
      continue;
    }
    const content = heading ? `**${(heading[1] ?? "").trim()}**` : line.trim();
    if (last?.kind === "p") last.lines.push(content);
    else blocks.push({ kind: "p", lines: [content] });
  }
  return blocks;
}

const INLINE = /(\*\*[^*\n]+\*\*|`[^`\n]+`)/g;
const LINK = /\[([^\]\n]+)\]\([^)\s]+\)/g;

export function renderInline(text: string): ReactNode[] {
  return text
    .replace(LINK, "$1")
    .split(INLINE)
    .filter((part) => part !== "")
    .map((part, index) => {
      if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
        return (
          <strong key={index} className="font-semibold text-foreground">
            {part.slice(2, -2)}
          </strong>
        );
      }
      if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
        return (
          <code key={index} className="rounded bg-muted px-1 py-px font-mono text-[0.85em] text-foreground">
            {part.slice(1, -1)}
          </code>
        );
      }
      return <Fragment key={index}>{part}</Fragment>;
    });
}

export function SafeMarkdown({ text }: { text: string }) {
  return (
    <div className="flex flex-col gap-2">
      {parseBlocks(text).map((block, index) => {
        if (block.kind === "p") {
          return (
            <p key={index}>
              {block.lines.map((line, lineIndex) => (
                <Fragment key={lineIndex}>
                  {lineIndex > 0 && <br />}
                  {renderInline(line)}
                </Fragment>
              ))}
            </p>
          );
        }
        const List = block.kind;
        return (
          <List key={index} className={`flex flex-col gap-1 pl-5 ${block.kind === "ul" ? "list-disc" : "list-decimal"} marker:text-muted-foreground`}>
            {block.items.map((item, itemIndex) => (
              <li key={itemIndex}>{renderInline(item)}</li>
            ))}
          </List>
        );
      })}
    </div>
  );
}
