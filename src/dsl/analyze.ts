import { walk, type Node } from "../node.js";
import { DslError, toAST } from "./ast.js";
import type { Expr, Span } from "./ast.js";
import { idSpan, lower } from "./lower.js";
import type { Warning } from "./lower.js";

export type QueryAnalysis =
  | { ok: true; expr: Expr; node: Node; warnings: Warning[] }
  | { ok: false; error: string; span: Span };

/** Parse and lower a query, catching errors. Spans are relative to `text`. */
export function analyzeQuery(text: string): QueryAnalysis {
  try {
    const expr = toAST(text);
    return { ok: true, expr, ...lower(expr) };
  } catch (error) {
    if (error instanceof DslError) {
      return { ok: false, error: error.message, span: error.span };
    }
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
      span: { from: 0, to: text.length },
    };
  }
}

/** The smallest node of a lowered query whose span contains `pos`. */
export function nodeAt(root: Node, pos: number): Node | null {
  let best: { node: Node; size: number } | null = null;
  for (const node of walk(root)) {
    const span = idSpan(node.id);
    if (!span || pos < span.from || pos > span.to) {
      continue;
    }
    const size = span.to - span.from;
    if (best === null || size <= best.size) {
      best = { node, size };
    }
  }
  return best?.node ?? null;
}
