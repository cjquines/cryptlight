import type { Node, NodeId } from "../node.js";
import { DslError } from "./ast.js";
import type { Arg, Binary, Call, Expr, Span } from "./ast.js";
import type { LoweredArg } from "./ops.js";
import { OP_BY_NAME } from "./ops.js";

function spanId({ from, to }: Span): NodeId {
  return `${from}-${to}`;
}

/**
 * The span of source a node id names, or null for nodes `lower` makes up
 * (ids like `from-to/any`), which name no source of their own.
 */
export function idSpan(id: NodeId): Span | null {
  const match = /^(\d+)-(\d+)$/.exec(id);
  return match ? { from: Number(match[1]), to: Number(match[2]) } : null;
}

export type Warning = {
  span: Span;
  code:
    | "bare-in-literal-position"
    | "literal-in-synonym-position"
    | "literal-at-top";
};

/**
 * Lower an expression to a Node, and raise any warnings. Non-obvious lowerings:
 * - `x = _(??A???)` is a `match` on x, not an intersection with all words.
 * - The answer must be word-like, unless the query says otherwise with a `_`.
 */
export function lower(expr: Expr): { node: Node; warnings: Warning[] } {
  const warnings: Warning[] = [];
  const node = lowerExpr(expr, "top", warnings);
  // An answer with no `_` of its own must still be word-like.
  if (answerHasPattern(expr)) {
    return { node, warnings };
  }
  return {
    node: { id: `${node.id}/wordlike`, op: "wordlike", children: [node] },
    warnings,
  };
}

/** `_`, `_(…)`, or either with `?`: what a pattern means, or null. */
function asPattern(
  expr: Expr,
): { pattern: string | null; loose: boolean; span: Span } | null {
  if (expr.type === "pattern") {
    return { pattern: expr.pattern, loose: false, span: expr.span };
  }
  if (
    expr.type === "call" &&
    expr.op === "synonym" &&
    expr.recv.type === "pattern"
  ) {
    return { pattern: expr.recv.pattern, loose: true, span: expr.span };
  }
  return null;
}

/** Whether the answer, or any side of a top-level `=`, is a pattern. */
function answerHasPattern(expr: Expr): boolean {
  if (expr.type === "intersect") {
    return answerHasPattern(expr.left) || answerHasPattern(expr.right);
  }
  return asPattern(expr) !== null;
}

/**
 * `_` is any wordlist word, `_?` any string of letters; either matches the
 * pattern, if given.
 */
function lowerPattern(
  pattern: string | null,
  loose: boolean,
  span: Span,
): Node {
  const id = spanId(span);
  const source: Node = loose
    ? { id, op: "any", length: [0, null] }
    : { id, op: "wordlist" };
  return pattern === null
    ? source
    : {
        id,
        op: "match",
        pattern,
        children: [{ ...source, id: `${id}/${source.op}` }],
      };
}

/**
 * Where an expression sits, for warnings: at the top (or a side of `=`), in a
 * position that's almost always literal or almost always a synonym (per op;
 * see `OpDef.receiver`), or anywhere else.
 *
 * TODO: i really dislike this design. things should know which *context* they
 * appear in instead, and we should also have an *expected type* of things
 * in a given context?
 */
type Position = "top" | "literal" | "synonym" | "other";

function lowerExpr(expr: Expr, pos: Position, warnings: Warning[]): Node {
  const id = spanId(expr.span);
  const go = (e: Expr, p: Position = "other") => lowerExpr(e, p, warnings);

  switch (expr.type) {
    case "word": {
      const literal = expr.caps || expr.quoted;
      if (literal && pos === "top") {
        warnings.push({ span: expr.span, code: "literal-at-top" });
      }
      if (literal && pos === "synonym") {
        warnings.push({ span: expr.span, code: "literal-in-synonym-position" });
      }
      if (!literal && pos === "literal") {
        warnings.push({ span: expr.span, code: "bare-in-literal-position" });
      }
      return { id, op: literal ? "literal" : "synonym", text: expr.text };
    }
    case "pattern": {
      return lowerPattern(expr.pattern, false, expr.span);
    }
    case "intersect": {
      const [l, r] = [expr.left, expr.right];
      const [lp, rp] = [asPattern(l), asPattern(r)];
      // One side is a pattern (or bare `_`): match the other side against it.
      if (lp && !rp) {
        return matchAgainst(lp, r, id, warnings);
      }
      if (rp && !lp) {
        return matchAgainst(rp, l, id, warnings);
      }
      const left = go(l, "top");
      const right = go(r, "top");
      // Intersect materializes its left side and checks the right against
      // it, so the order the sides are typed in shouldn't decide that.
      const [first, second] =
        cost(right) < cost(left) ? [right, left] : [left, right];
      return { id, op: "intersect", children: [first, second] };
    }
    case "binary": {
      return lowerBinary(expr.op, go(expr.left), go(expr.right), id);
    }
    case "slice": {
      return {
        id,
        op: "slice",
        selections: [expr.selection],
        mode: expr.mode,
        children: [go(expr.recv, "literal")],
      };
    }
    case "each": {
      return {
        id,
        op: "eachWord",
        body: go(expr.body),
        children: [go(expr.recv, "literal")],
      };
    }
    case "hole": {
      return { id: `${id}/hole`, op: "hole" };
    }
    case "call": {
      return lowerCall(expr, id, warnings);
    }
  }
}

/**
 * Lowering `other = _(…)` to a match on other. Without `?`, other must also
 * be a wordlist word.
 */
function matchAgainst(
  { pattern, loose, span }: NonNullable<ReturnType<typeof asPattern>>,
  other: Expr,
  id: NodeId,
  warnings: Warning[],
): Node {
  let node = lowerExpr(other, "top", warnings);
  if (!loose) {
    // Materialize other first: checking a candidate against the wordlist is
    // cheap, enumerating it isn't.
    node = {
      id: pattern === null ? id : `${id}/intersect`,
      op: "intersect",
      children: [node, { id: spanId(span), op: "wordlist" }],
    };
    if (pattern === null) {
      return node;
    }
  }
  return { id, op: "match", pattern: pattern ?? "^.*$", children: [node] };
}

/** How expensive materializing a node is. */
function cost(node: Node): number {
  switch (node.op) {
    case "literal":
    case "synonym":
    case "values":
      return 0;
    default:
      return 1;
  }
}

function lowerBinary(
  op: Binary["op"],
  left: Node,
  right: Node,
  id: NodeId,
): Node {
  switch (op) {
    case "in":
      return { id, op: "insert", children: [right, left] };
    case "around":
      return { id, op: "insert", children: [left, right] };
    case "+":
      return { id, op: "concat", children: [left, right] };
    case "-":
      return { id, op: "delete", children: [left, right] };
    case "from":
      return { id, op: "delete", children: [right, left] };
    case "|": {
      // TODO: we should flatten concat as well
      const flat = (n: Node) => (n.op === "union" ? n.children : [n]);
      return { id, op: "union", children: [...flat(left), ...flat(right)] };
    }
  }
}

function lowerCall(
  call: Call & { span: Span },
  id: NodeId,
  warnings: Warning[],
): Node {
  const { recv, op, args } = call;

  if (op === "synonym") {
    if (recv.type === "pattern") {
      return lowerPattern(recv.pattern, true, call.span);
    }
    if (recv.type !== "word") {
      throw new DslError(
        "? can only mark a word as a synonym, or loosen _",
        call.span,
      );
    }
    return { id, op: "synonym", text: recv.text };
  }

  const def = OP_BY_NAME.get(op);
  if (!def) {
    throw new DslError(`unknown op: ${op}`, call.span);
  }

  const loweredArg = (arg: Arg): LoweredArg =>
    arg.type === "num"
      ? { type: "num", value: arg.value }
      : { type: "node", node: lowerExpr(arg.expr, "other", warnings) };

  const loweredRecv = lowerExpr(recv, def.receiver ?? "other", warnings);
  const loweredArgs = args.map(loweredArg);
  try {
    return def.lower(loweredRecv, loweredArgs, id);
  } catch (error) {
    // The ops table doesn't know spans; attribute its errors to this call.
    if (error instanceof DslError) throw error;
    throw new DslError((error as Error).message, call.span);
  }
}
