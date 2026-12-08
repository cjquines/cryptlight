import type { Node, NodeId } from "../node.js";
import { DslError } from "./ast.js";
import type { Arg, Binary, Call, Expr, Pattern, Span } from "./ast.js";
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
  code: "bare-in-literal-position" | "literal-at-top";
};

/**
 * Lower an expression to a Node, and raise any warnings. The only non-obvious
 * lowering is something like `x = _(??A???)`, which lowers to a `match` on x,
 * not an `intersection`.
 */
export function lower(expr: Expr): { node: Node; warnings: Warning[] } {
  const warnings: Warning[] = [];
  const node = lowerExpr(expr, "top", warnings);
  return { node, warnings };
}

/**
 * Where an expression sits, for warnings: at the top (or a side of `=`), in a
 * position that's almost always literal, or anywhere else.
 *
 * TODO: i really dislike this design. things should know which *context* they
 * appear in instead, and we should also have an *expected type* of things
 * in a given context?
 */
type Position = "top" | "literal" | "other";

function lowerExpr(expr: Expr, pos: Position, warnings: Warning[]): Node {
  const id = spanId(expr.span);
  const go = (e: Expr, p: Position = "other") => lowerExpr(e, p, warnings);

  switch (expr.type) {
    case "word": {
      const literal = expr.caps || expr.quoted;
      if (literal && pos === "top") {
        warnings.push({ span: expr.span, code: "literal-at-top" });
      }
      if (!literal && pos === "literal") {
        warnings.push({ span: expr.span, code: "bare-in-literal-position" });
      }
      return { id, op: literal ? "literal" : "synonym", text: expr.text };
    }
    case "pattern": {
      const any: Node = { id, op: "any", length: [0, null] };
      return expr.pattern === null
        ? any
        : {
            id,
            op: "match",
            pattern: expr.pattern,
            children: [{ ...any, id: `${id}/any` }],
          };
    }
    case "intersect": {
      const [l, r] = [expr.left, expr.right];
      // One side is a pattern (or bare `_`): match the other side against it.
      if (l.type === "pattern" && r.type !== "pattern") {
        return matchAgainst(l, r, id, warnings);
      }
      if (r.type === "pattern" && l.type !== "pattern") {
        return matchAgainst(r, l, id, warnings);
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
        mode: "keep",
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

/** Lowering an `=` to match. */
function matchAgainst(
  pattern: Pattern,
  other: Expr,
  id: NodeId,
  warnings: Warning[],
): Node {
  return {
    id,
    op: "match",
    pattern: pattern.pattern ?? "^.*$",
    children: [lowerExpr(other, "top", warnings)],
  };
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
    if (recv.type !== "word") {
      throw new DslError("? can only mark a word as a synonym", call.span);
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

  const loweredRecv = lowerExpr(
    recv,
    def.receiver === "literal" ? "literal" : "other",
    warnings,
  );
  const loweredArgs = args.map(loweredArg);
  try {
    return def.lower(loweredRecv, loweredArgs, id);
  } catch (error) {
    // The ops table doesn't know spans; attribute its errors to this call.
    if (error instanceof DslError) throw error;
    throw new DslError((error as Error).message, call.span);
  }
}
