import type { SyntaxNode } from "@lezer/common";
import type { IndexExpr, Selection } from "../node.js";
import { parser } from "./parser.js";

/**
 * A word or phrase, possibly quoted, possibly in caps;
 * `lower` converts to either literal or synonym.
 */
export type Word = {
  type: "word";
  text: string;
  caps: boolean;
  quoted: boolean;
};

function isCaps(text: string): boolean {
  return /\p{L}/u.test(text) && text === text.toUpperCase();
}

/**
 * `_(6)` is any wordlist word of length 6, similarly `_(??A???)`; bare `_` is
 * any word. With `?`, these are any strings of letters instead.
 */
export type Pattern = { type: "pattern"; pattern: string | null };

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

/** `recv.op(args)`. Sigils and prefix ops desugar to calls. */
export type Call = { type: "call"; recv: Expr; op: string; args: Arg[] };
export type Arg = { type: "expr"; expr: Expr } | { type: "num"; value: number };

const sigilToOp: Record<string, string> = {
  Anagram: "anagram",
  Reverse: "reverse",
  Synonym: "synonym",
};

function sigil(node: SyntaxNode): string {
  const s =
    node.getChild("Anagram") ??
    node.getChild("Reverse") ??
    node.getChild("Synonym");
  return sigilToOp[s!.name]!;
}

/** `left op right`. */
export type Binary = {
  type: "binary";
  op: "in" | "around" | "+" | "-" | "from" | "|";
  left: Expr;
  right: Expr;
};

const binaryOps: Record<string, Binary["op"]> = {
  In: "in",
  Around: "around",
  Concat: "+",
  Minus: "-",
  From: "from",
  Union: "|",
};

/** Illegal associativity: must be disambiguated with parens. */
const unmixable: Record<string, string[]> = {
  In: ["In", "Around"],
  Around: ["In", "Around"],
  Concat: ["Minus", "From"],
  Minus: ["Concat", "From"],
  From: ["Concat", "Minus", "From"],
};

function checkMixing(node: SyntaxNode): void {
  for (const child of exprChildren(node)) {
    if (unmixable[node.name]?.includes(child.name)) {
      throw new DslError(
        `ambiguous ${binaryOps[child.name]} inside ${binaryOps[node.name]}, add parens`,
        { from: child.from, to: child.to },
      );
    }
  }
}

/** `left = right`. */
export type Intersect = { type: "intersect"; left: Expr; right: Expr };

/** `recv[selection]` keeps the selected letters; `recv![selection]` drops them. */
export type Slice = {
  type: "slice";
  recv: Expr;
  selection: Selection;
  mode: "keep" | "delete";
};

/** `recv[[body]]`. */
export type Each = { type: "each"; recv: Expr; body: Expr };

/** What an Each body is applied to. */
export type Hole = { type: "hole" };

export type Expr = (
  Word | Pattern | Call | Binary | Intersect | Slice | Each | Hole
) & { span: Span };
export type Span = { from: number; to: number };

/** An error in a query, at `span` of the input. */
export class DslError extends Error {
  readonly span: Span;

  constructor(message: string, span: Span) {
    super(message);
    this.name = "DslError";
    this.span = span;
  }
}

const exprNodes = new Set([
  "Word",
  "Literal",
  "Pattern",
  "Parenthesized",
  "Postfix",
  "Call",
  "Slice",
  "Map",
  "Prefix",
  "SigilPrefix",
  "PrefixSlice",
  "In",
  "Around",
  "Concat",
  "Minus",
  "From",
  "Union",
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

function children(node: SyntaxNode): SyntaxNode[] {
  const out: SyntaxNode[] = [];
  for (let c = node.firstChild; c; c = c.nextSibling) {
    out.push(c);
  }
  return out;
}

/** Nodes whose operand is marked by an op before or after it, not between. */
const unaryNodes = new Set([
  "Postfix",
  "Call",
  "Slice",
  "Map",
  "Prefix",
  "SigilPrefix",
  "PrefixSlice",
]);

/**
 * A multi-word phrase has no visible edge, so a prefix or postfix op on one
 * must have it in parens: `(pai kia).heartless`, not `pai kia.heartless`.
 */
function checkGrouping(input: string, node: SyntaxNode): void {
  const operand = exprChildren(node)[0];
  const phrase = operand && input.slice(operand.from, operand.to);
  if (operand?.name !== "Word" || !/\s/.test(phrase!)) {
    return;
  }
  throw new DslError(`wrap ${JSON.stringify(phrase)} in parens`, {
    from: operand.from,
    to: operand.to,
  });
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

  if (unaryNodes.has(node.name)) {
    checkGrouping(input, node);
  }

  switch (node.name) {
    case "Word": {
      const word = text(node).replaceAll(/\s+/g, " ");
      return {
        type: "word",
        text: word,
        caps: isCaps(word),
        quoted: false,
        span,
      };
    }
    case "Literal": {
      const word = text(node).slice(1, -1);
      return {
        type: "word",
        text: word,
        caps: isCaps(word),
        quoted: true,
        span,
      };
    }
    case "Pattern": {
      const raw = text(node);
      let pattern: string | null = null;
      if (raw !== "_") {
        try {
          pattern = patternToRegex(raw.slice(2, -1));
        } catch (error) {
          throw new DslError((error as Error).message, span);
        }
      }
      return { type: "pattern", pattern, span };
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
    case "Prefix": {
      return call(exprChildren(node)[0]!, text(node.getChild("OpName")!));
    }
    case "Slice":
    case "PrefixSlice": {
      return {
        type: "slice",
        recv: nodeToAST(input, exprChildren(node)[0]!),
        selection: selectionToAST(
          input,
          node.getChild("SliceBody")!.firstChild!,
        ),
        mode: node.getChild("Complement") ? "delete" : "keep",
        span,
      };
    }
    case "Map": {
      let body: Expr = { type: "hole", span };
      const sliceBody = node.getChild("SliceBody");
      if (sliceBody) {
        const selection = selectionToAST(input, sliceBody.firstChild!);
        body = { type: "slice", recv: body, selection, mode: "keep", span };
      } else {
        for (const step of node
          .getChild("WordChain")!
          .getChildren("WordStep")) {
          const opName = step.getChild("OpName");
          const argList = step.getChild("ArgList");
          const recv: Expr = body;
          body = {
            type: "call",
            recv,
            op: opName ? text(opName) : sigil(step),
            args: argList ? argsToAST(input, argList) : [],
            span: { from: span.from, to: step.to },
          };
        }
      }
      return {
        type: "each",
        recv: nodeToAST(input, exprChildren(node)[0]!),
        body,
        span,
      };
    }
    case "In":
    case "Around":
    case "Concat":
    case "Minus":
    case "From":
    case "Union": {
      checkMixing(node);
      const [left, right] = exprChildren(node);
      return {
        type: "binary",
        op: binaryOps[node.name]!,
        left: nodeToAST(input, left!),
        right: nodeToAST(input, right!),
        span,
      };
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

function selectionToAST(input: string, body: SyntaxNode): Selection {
  // Indices count from 1, so a literal 0 is a mistake, probably a 0-based one.
  const index = (node: SyntaxNode): IndexExpr => {
    const value = indexToAST(input, node);
    if (value === 0) {
      throw new DslError("indices start at 1", {
        from: node.from,
        to: node.to,
      });
    }
    return value;
  };
  if (body.name === "IndexList") {
    return { kind: "at", indices: body.getChildren("IndexExpr").map(index) };
  }
  const slots: (IndexExpr | null)[] = [null, null, null];
  let slot = 0;
  for (const child of children(body)) {
    if (child.name === ":") {
      slot++;
    } else if (child.name === "IndexExpr") {
      slots[slot] = slot < 2 ? index(child) : indexToAST(input, child);
    }
  }
  const [start, stop, step] = slots;
  return { kind: "range", start: start!, stop: stop!, step: step! };
}

function indexToAST(input: string, node: SyntaxNode): IndexExpr {
  const inner = node.name === "IndexExpr" ? node.firstChild! : node;
  const text = input.slice(inner.from, inner.to);
  switch (inner.name) {
    case "Number":
      return parseInt(text, 10);
    case "IndexName":
      return "n";
    case "IndexParens":
    case "IndexNeg": {
      const value = indexToAST(input, inner.getChild("IndexExpr")!);
      if (inner.name === "IndexParens") {
        return value;
      }
      return typeof value === "number"
        ? -value
        : { op: "-", left: 0, right: value };
    }
    case "IndexBinary": {
      const [left, op, right] = children(inner);
      return {
        op: op!.name as "+" | "-" | "*" | "/" | "//",
        left: indexToAST(input, left!),
        right: indexToAST(input, right!),
      };
    }
    default:
      throw new Error(`unexpected index node: ${inner.name}`);
  }
}

function argsToAST(input: string, argList: SyntaxNode): Arg[] {
  const args: Arg[] = [];
  for (const arg of argList.getChildren("Argument")) {
    const child = arg.firstChild!;
    if (child.name === "Integer") {
      const value = parseInt(input.slice(child.from, child.to), 10);
      args.push({ type: "num", value });
    } else {
      args.push({ type: "expr", expr: nodeToAST(input, child) });
    }
  }
  return args;
}

/** Parse an expression. Throws a DslError on a syntax error. */
export function toAST(input: string): Expr {
  const tree = parser.parse(input);
  // Lezer recovers by inserting error nodes; throw if they exist.
  tree.iterate({
    enter: (node) => {
      if (node.type.isError) {
        throw new DslError(`syntax error at ${node.from}`, {
          from: node.from,
          to: node.to,
        });
      }
    },
  });
  const top = tree.topNode.firstChild;
  if (!top) {
    throw new DslError("empty query", { from: 0, to: input.length });
  }
  return nodeToAST(input, top);
}
