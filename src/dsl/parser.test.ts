import { testTree } from "@lezer/generator/test";
import { describe, expect, test } from "vitest";
import { parser } from "./parser.js";

function parses(input: string, spec: string) {
  expect(() => {
    testTree(parser.parse(input), spec);
  }).not.toThrow();
}

describe("parser", () => {
  test("postfix sigils", () => {
    parses(
      `"tad"* + profit<`,
      `Program(Concat(Postfix(Literal, Anagram), Postfix(Word, Reverse)))`,
    );
    parses(`"mine, informally"?`, `Program(Postfix(Literal, Lookup))`);
  });

  test("prefix sigils and prefix ops", () => {
    parses(
      `*("opens" + "often".prefix)`,
      `Program(SigilPrefix(Anagram, Parenthesized(Concat(Literal, Call(Literal, OpName)))))`,
    );
    parses(
      `prefix:"shivering" + tree trunk`,
      `Program(Concat(Prefix(OpName, Literal), Word))`,
    );
  });

  test("adjacent words form one phrase", () => {
    parses(`tree trunk's`, `Program(Word)`);
  });

  test("in binds tighter than + and -", () => {
    parses(
      `"finish".first + "unsewn".ends in milne`,
      `Program(Concat(Call(Literal, OpName), In(Call(Literal, OpName), in, Word)))`,
    );
    parses(`rice cake - heavy`, `Program(Minus(Word, Word))`);
  });

  test("union and intersect", () => {
    parses(`a | b = c`, `Program(Intersect(Union(Word, Word), Word))`);
  });

  test("slices", () => {
    parses(
      `"gems"[:2]`,
      `Program(Slice(Literal, "[", SliceBody(Range(":", IndexExpr(Number))), "]"))`,
    );
    parses(
      `"salzburg"[0, -1]`,
      `Program(Slice(Literal, "[", SliceBody(IndexList(IndexExpr(Number), ",", IndexExpr(IndexNeg(IndexExpr(Number))))), "]"))`,
    );
    parses(
      `x[[1]]`,
      `Program(EachWord(Word, "[[", SliceBody(IndexList(IndexExpr(Number))), "]]"))`,
    );
    parses(
      `x[[.heart<]]`,
      `Program(EachWord(Word, "[[", WordChain(WordStep(".", OpName), WordStep(Reverse)), "]]"))`,
    );
    parses(
      `x[(n-1)//2:]`,
      `Program(Slice(Word, "[", SliceBody(Range(IndexExpr(IndexBinary(IndexExpr(IndexParens(IndexExpr(IndexBinary(IndexExpr(IndexName), IndexExpr(Number))))), IndexExpr(Number))), ":")), "]"))`,
    );
  });

  test("method call with expression and number args", () => {
    parses(
      `"friend".drop(2, -1)`,
      `Program(Call(Literal, OpName, ArgList(Argument(Integer(Number)), Argument(Integer(Number)))))`,
    );
    parses(
      `band.replace(x, y)`,
      `Program(Call(Word, OpName, ArgList(Argument(Word), Argument(Word))))`,
    );
  });

  test("any", () => {
    parses(`_ + LOG`, `Program(Concat(Any, Word))`);
  });
});
