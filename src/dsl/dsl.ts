import { build } from "../node.js";
import type { Wordset } from "../wordset.js";
import { toAST } from "./ast.js";
import { lower } from "./lower.js";

export { DslError, patternToRegex, toAST } from "./ast.js";
export type {
  Arg,
  Binary,
  Call,
  Expr,
  Intersect,
  Pattern,
  Slice,
  Span,
  Word,
} from "./ast.js";
export { lower } from "./lower.js";
export type { Warning } from "./lower.js";
export { OPS } from "./ops.js";
export type { OpDef } from "./ops.js";
export { parser } from "./parser.js";

export function query(input: string): Wordset {
  return build(lower(toAST(input)).node);
}
