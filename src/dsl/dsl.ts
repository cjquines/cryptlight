import { build } from "../node.js";
import type { Wordset } from "../wordset.js";
import { toAST } from "./ast.js";
import { lower } from "./lower.js";

export { patternToRegex, toAST } from "./ast.js";
export type { Any, Arg, Call, Expr, Intersect, Span, Word } from "./ast.js";
export { lower } from "./lower.js";

export function query(input: string): Wordset {
  return build(lower(toAST(input)));
}
