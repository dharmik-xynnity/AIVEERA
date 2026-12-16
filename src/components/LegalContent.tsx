import { Fragment } from "react";
import { cn } from "@/lib/utils";

/**
 * Renders the light Markdown of legal documents (Admin → Legal documents) as React elements — never as HTML, so the
 * text cannot inject markup. Supported: # / ## / ### headings, paragraphs, "- " or "* " bullet lists, "1. " numbered
 * lists and **bold**. Usable from server and client components.
 */

function inline(text: string): React.ReactNode {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, i) =>
    part.startsWith("**") && part.endsWith("**") && part.length > 4 ? <strong key={i} className="font-semibold text-slate-900">{part.slice(2, -2)}</strong> : <Fragment key={i}>{part}</Fragment>,
  );
}

type Block =
  | { type: "h"; level: 1 | 2 | 3; text: string }
  | { type: "p"; text: string }
  | { type: "ul" | "ol"; items: string[] };

export function parseLegalMarkdown(source: string): Block[] {
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  let list: { type: "ul" | "ol"; items: string[] } | null = null;
  const flush = () => {
    if (paragraph.length) blocks.push({ type: "p", text: paragraph.join(" ") });
    paragraph = [];
    if (list) blocks.push(list);
    list = null;
  };
  for (const raw of source.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trim();
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    const bullet = /^[-*]\s+(.*)$/.exec(line);
    const numbered = /^\d+[.)]\s+(.*)$/.exec(line);
    if (!line) flush();
    else if (heading) {
      flush();
      blocks.push({ type: "h", level: heading[1]!.length as 1 | 2 | 3, text: heading[2]! });
    } else if (bullet || numbered) {
      const type = bullet ? "ul" : "ol";
      if (paragraph.length || (list && list.type !== type)) flush();
      list ??= { type, items: [] };
      list.items.push((bullet ?? numbered)![1]!);
    } else {
      if (list) flush();
      paragraph.push(line);
    }
  }
  flush();
  return blocks;
}

/** A heading's anchor id ("2. Issuing certificates" → "issuing-certificates"), shared by the content and its table of contents. */
export function legalAnchor(text: string) {
  return text.replace(/\*\*/g, "").replace(/^\d+[.)]\s*/, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "section";
}

/** The document's sections (## headings), for a table of contents. */
export function legalSections(source: string) {
  return parseLegalMarkdown(source)
    .filter((b): b is Extract<Block, { type: "h" }> => b.type === "h" && b.level === 2)
    .map((b) => ({ id: legalAnchor(b.text), text: b.text.replace(/\*\*/g, "") }));
}

export function LegalContent({ content, className, skipTitle }: { content: string; className?: string; skipTitle?: boolean }) {
  let blocks = parseLegalMarkdown(content);
  // pages that print the title themselves drop a leading "# Title"
  if (skipTitle && blocks[0]?.type === "h" && blocks[0].level === 1) blocks = blocks.slice(1);
  return (
    <div className={cn("space-y-4 text-[14px] leading-relaxed text-slate-600", className)}>
      {blocks.map((b, i) => {
        if (b.type === "h") {
          if (b.level === 1) return <h2 key={i} className="pt-2 text-2xl font-semibold tracking-tight text-slate-900">{inline(b.text)}</h2>;
          if (b.level === 2) return <h3 key={i} id={legalAnchor(b.text)} className="scroll-mt-24 pt-4 text-lg font-semibold text-slate-900">{inline(b.text)}</h3>;
          return <h4 key={i} className="pt-2 text-base font-semibold text-slate-900">{inline(b.text)}</h4>;
        }
        if (b.type === "p") return <p key={i}>{inline(b.text)}</p>;
        const List = b.type === "ul" ? "ul" : "ol";
        return (
          <List key={i} className={cn("space-y-1.5 pl-5", b.type === "ul" ? "list-disc" : "list-decimal")}>
            {b.items.map((item, j) => <li key={j}>{inline(item)}</li>)}
          </List>
        );
      })}
    </div>
  );
}
