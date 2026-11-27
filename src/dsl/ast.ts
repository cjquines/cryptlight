import type { SyntaxNode } from "@lezer/common";
import { parser } from "./parser.js";

/**
 * An all-caps word is always literal; otherwise it's either literal or synonym
 * depending on context; see `lower`.
 */
export type Word = { type: "word"; text: string; caps: boolean };

function isCaps(text: string): boolean {
  return /\p{L}/u.test(text) && text === text.toUpperCase();
}

/**
 * `_(6)` is any string of len 6, similarly `_(??A???)`. Bare `_` is any.
 * TODO: rename this to Pattern
 */
export type Any = { type: "any"; pattern: string | null };

export function patternToRegex(input: string): string {
  const parts = [];
  for (const [token] of input.matchAll(/\d+|[?.]|[a-zA-Z]|[\s,-]+|./g)) {
    if (/^\d+$/.test(token)) {
      parts.push(`.{${token}}`);
    } else if (/^[?.]$/.test(token)) {
      parts.push(".");
    } else if (/^[a-zA-Z]$/.test(token)) {
      parts.push(token.toUpperCase());
    } else if (!/^[\s,-]+$/.test(token)) {
      throw new Error(
        `unexpected ${JSON.stringify(token)} in pattern: ${input}`,
      );
    }
  }
  if (parts.length === 0) {
    throw new Error("empty pattern");
  }
  return `^${parts.join("")}$`;
}

/**
 * `recv.op(args)`. Sigils, prefix ops, infix ops, and indexing all desugar to
 * calls.
 */
export type Call = { type: "call"; recv: Expr; op: string; args: Arg[] };
export type Arg = { type: "expr"; expr: Expr } | { type: "num"; value: number };

const sigilToOp: Record<string, string> = {
  Anagram: "anagram",
  Reverse: "reverse",
  Lookup: "lookup",
};

function sigil(node: SyntaxNode): string {
  const s =
    node.getChild("Anagram") ??
    node.getChild("Reverse") ??
    node.getChild("Lookup");
  return sigilToOp[s!.name]!;
}

/** `left = right`. */
export type Intersect = { type: "intersect"; left: Expr; right: Expr };

export type Expr = (Word | Any | Call | Intersect) & { span: Span };
export type Span = { from: number; to: number };

const exprNodes = new Set([
  "Word",
  "Any",
  "Parenthesized",
  "Postfix",
  "Call",
  "Index",
  "Prefix",
  "SigilPrefix",
  "Concat",
  "Intersect",
]);

function exprChildren(node: SyntaxNode): SyntaxNode[] {
  const children: SyntaxNode[] = [];
  for (let c = node.firstChild; c; c = c.nextSibling) {
    if (exprNodes.has(c.name)) {
      children.push(c);
    }
  }
  return children;
}

function nodeToAST(input: string, node: SyntaxNode): Expr {
  const span = { from: node.from, to: node.to };
  const text = (n: SyntaxNode) => input.slice(n.from, n.to);
  const call = (recv: SyntaxNode, op: string, args: Arg[] = []): Expr => ({
    type: "call",
    recv: nodeToAST(input, recv),
    op,
    args,
    span,
  });

  switch (node.name) {
    case "Word": {
      const raw = text(node);
      const word = raw.startsWith('"')
        ? raw.slice(1, -1)
        : raw.replaceAll(/\s+/g, " ");
      return { type: "word", text: word, caps: isCaps(word), span };
    }
    case "Any": {
      const raw = text(node);
      const pattern = raw === "_" ? null : patternToRegex(raw.slice(2, -1));
      return { type: "any", pattern, span };
    }
    case "Parenthesized": {
      return nodeToAST(input, exprChildren(node)[0]!);
    }
    case "Postfix":
    case "SigilPrefix": {
      return call(exprChildren(node)[0]!, sigil(node));
    }
    case "Call": {
      const argList = node.getChild("ArgList");
      return call(
        exprChildren(node)[0]!,
        text(node.getChild("OpName")!),
        argList ? argsToAST(input, argList) : [],
      );
    }
    case "Index": {
      const value = parseInt(text(node.getChild("Number")!), 10);
      return call(exprChildren(node)[0]!, "index", [{ type: "num", value }]);
    }
    case "Prefix": {
      return call(exprChildren(node)[0]!, text(node.getChild("OpName")!));
    }
    case "Concat": {
      const [left, right] = exprChildren(node);
      return call(left!, "concat", [
        { type: "expr", expr: nodeToAST(input, right!) },
      ]);
    }
    case "Intersect": {
      const [left, right] = exprChildren(node);
      return {
        type: "intersect",
        left: nodeToAST(input, left!),
        right: nodeToAST(input, right!),
        span,
      };
    }
    default: {
      throw new Error(`unexpected node: ${node.name}`);
    }
  }
}

function argsToAST(input: string, argList: SyntaxNode): Arg[] {
  const args: Arg[] = [];
  for (const arg of argList.getChildren("Argument")) {
    const child = arg.firstChild!;
    if (child.name === "Number") {
      const value = parseInt(input.slice(child.from, child.to), 10);
      args.push({ type: "num", value });
    } else {
      args.push({ type: "expr", expr: nodeToAST(input, child) });
    }
  }
  return args;
}

/** Parse an expression. Throws on a syntax error. */
export function toAST(input: string): Expr {
  const tree = parser.parse(input);
  // Lezer recovers inserts error nodes; throw if they exist.
  tree.iterate({
    enter: (node) => {
      if (node.type.isError) {
        throw new Error(`syntax error at ${node.from}: ${input}`);
      }
    },
  });
  const top = tree.topNode.firstChild;
  if (!top) {
    throw new Error(`empty query: ${input}`);
  }
  return nodeToAST(input, top);
}
