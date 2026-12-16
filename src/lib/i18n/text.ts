import { createElement, Fragment, type ReactNode } from "react";

/**
 * Interface text keyed by its English source: tr("Showing {0} of {1}", from, total). Text without a translation stays
 * English. Dictionaries are in ./text/<locale>.json (English → translation); a translation may reorder or drop the
 * numbered placeholders.
 */
export type TextDictionary = Record<string, string>;
type Plain = string | number | boolean | null | undefined;

export interface Tr {
  (text: string): string;
  <T extends ReactNode>(text: T): T;
  (text: string, ...args: Plain[]): string;
  (text: string, ...args: ReactNode[]): ReactNode;
  /** A message produced by the server, whose placeholders are already filled in ("3 rows need attention."). */
  message: <T>(text: T) => T;
}

const isPlain = (v: ReactNode): v is Plain => v === null || v === undefined || ["string", "number", "boolean"].includes(typeof v);
const show = (v: Plain) => (v === null || v === undefined || typeof v === "boolean" ? "" : String(v));

interface Pattern {
  test: RegExp;
  order: number[];
  translation: string;
}
const patternCache = new WeakMap<TextDictionary, Pattern[]>();

/** Dictionary entries with placeholders, as patterns that recognise the finished sentence. */
function patterns(dict: TextDictionary): Pattern[] {
  let list = patternCache.get(dict);
  if (!list) {
    list = [];
    for (const [source, translation] of Object.entries(dict).sort((a, b) => b[0].length - a[0].length)) { // most specific first
      if (!source.includes("{0}")) continue;
      const literal = source.replace(/\{\d+\}/g, "").replace(/[^\p{L}]/gu, "");
      if (literal.length < 4) continue; // "{0} of {1}" would match anything
      const order: number[] = [];
      const body = source.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\\\{(\d+)\\\}/g, (_, n: string) => { order.push(Number(n)); return "(.*?)"; });
      list.push({ test: new RegExp(`^${body}$`, "su"), order, translation });
    }
    patternCache.set(dict, list);
  }
  return list;
}

/** Spaces around a text are kept but are not part of its key. */
function lookup(dict: TextDictionary | null, text: string): string {
  if (!dict) return text;
  if (dict[text]) return dict[text];
  const key = text.trim();
  return key !== text && dict[key] ? text.replace(key, () => dict[key]) : text;
}

export function makeTr(dict: TextDictionary | null): Tr {
  const tr = (text: ReactNode, ...args: ReactNode[]): ReactNode => {
    if (typeof text !== "string") return text;
    const source = lookup(dict, text);
    if (!args.length) return source;
    if (args.every(isPlain)) return source.replace(/\{(\d+)\}/g, (m, n: string) => (Number(n) < args.length ? show(args[Number(n)] as Plain) : m));
    return createElement(Fragment, null, ...source.split(/(\{\d+\})/).filter(Boolean).map((piece) => {
      const m = /^\{(\d+)\}$/.exec(piece);
      return m ? args[Number(m[1])] : piece;
    }));
  };
  const translate = (text: string): string => {
    if (!dict) return text;
    const exact = lookup(dict, text);
    if (exact !== text) return exact;
    // A filled-in value may itself be a list of known texts ("a number, a symbol").
    const part = (value: string): string => dict[value] ?? (value.includes(", ") ? value.split(", ").map(translate).join(", ") : value);
    for (const p of patterns(dict)) {
      const m = p.test.exec(text);
      if (!m) continue;
      return p.translation.replace(/\{(\d+)\}/g, (whole, n: string) => {
        const at = p.order.indexOf(Number(n));
        return at < 0 ? whole : part(m[at + 1]);
      });
    }
    return text;
  };
  const message = (text: unknown) => (typeof text === "string" ? translate(text) : text);
  return Object.assign(tr, { message }) as unknown as Tr;
}
