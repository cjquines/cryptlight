import type { Node, NodeId } from "../node.js";
import type { Any, Arg, Call, Expr, Span } from "./ast.js";
import type { Default, LoweredArg } from "./ops.js";
import { OP_BY_NAME } from "./ops.js";

/** How a plain word reads in some position, after resolving `inherit`. */
type Context = Exclude<Default, "inherit">;

/** A node's id: the span of the query it came from. */
function spanId({ from, to }: Span): NodeId {
  return `${from}-${to}`;
}

/**
 * Lower an expression to a Node. Each node's id is the span it came from, as
 * `from-to`, so results and plans can be traced back to the query text.
 *
 * Whether a plain word is a literal or a lookup depends on where it is: each
 * op declares a default for its receiver and its word arguments, and the top
 * level and both sides of `=` are lookups. `+` passes along the default of
 * where it is, so `(a + b)*` has literals and `a + b` has lookups. An
 * all-caps word (`LOG`) is always a literal; `word?` is always a lookup.
 *
 * `x = _(??A???)` lowers to a `match` on x, not an intersection: Intersect
 * doesn't share one side's pattern with the other, but Match pushes its
 * pattern down, so x (and both sides of `d = w = _(…)`) are planned with it.
 */
export function lower(expr: Expr): Node {
  return lowerExpr(expr, "lookup");
}

function lowerExpr(expr: Expr, context: Context): Node {
  const id = spanId(expr.span);
  switch (expr.type) {
    case "word": {
      const literal = expr.caps || context === "literal";
      return { id, op: literal ? "literal" : "synonym", text: expr.text };
    }
    case "any": {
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
      if (l.type === "any" && r.type !== "any") {
        return matchAgainst(l, r, id);
      }
      if (r.type === "any" && l.type !== "any") {
        return matchAgainst(r, l, id);
      }
      const left = lowerExpr(expr.left, "lookup");
      const right = lowerExpr(expr.right, "lookup");
      // Intersect materializes its left side and checks the right against
      // it, so the order the sides are typed in shouldn't decide that.
      const [first, second] =
        cost(right) < cost(left) ? [right, left] : [left, right];
      return { id, op: "intersect", children: [first, second] };
    }
    case "call": {
      return lowerCall(expr, id, context);
    }
  }
}

function matchAgainst(any: Any, other: Expr, id: NodeId): Node {
  return {
    id,
    op: "match",
    pattern: any.pattern ?? "^.*$",
    children: [lowerExpr(other, "lookup")],
  };
}

/**
 * A rough rank of how expensive a node is to materialize: words are cheap,
 * everything else isn't. (A bare `_` side never gets here; see above.)
 */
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

function resolve(d: Default, context: Context): Context {
  return d === "inherit" ? context : d;
}

function lowerCall(call: Call, id: NodeId, context: Context): Node {
  const { recv, op, args } = call;
  const def = OP_BY_NAME.get(op);
  if (!def) {
    throw new Error(`unknown op: ${op}`);
  }

  // `?` / `syn:` force a word to be a lookup, overriding its position's
  // default. They act on the raw word, before it would otherwise be lowered.
  if (def.forcesLookup) {
    if (recv.type !== "word") {
      throw new Error(`${op} can only mark a word as a lookup`);
    }
    if (args.length !== 0) {
      throw new Error(`${op} expects 0 argument(s), got ${args.length}`);
    }
    return { id, op: "synonym", text: recv.text };
  }

  const argContext = resolve(def.args ?? "lookup", context);
  const loweredArg = (arg: Arg): LoweredArg =>
    arg.type === "num"
      ? { type: "num", value: arg.value }
      : { type: "node", node: lowerExpr(arg.expr, argContext) };

  return def.lower!(
    lowerExpr(recv, resolve(def.receiver, context)),
    args.map(loweredArg),
    id,
  );
}
