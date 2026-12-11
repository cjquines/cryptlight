import { describe, expect, test } from "vitest";
import { DslError, patternToRegex, toAST } from "./ast.js";

function unspanned(x: unknown): unknown {
  if (Array.isArray(x)) {
    return x.map(unspanned);
  }
  if (x && typeof x === "object") {
    return Object.fromEntries(
      Object.entries(x)
        .filter(([k]) => k !== "span")
        .map(([k, v]) => [k, unspanned(v)]),
    );
  }
  return x;
}

const shape = (input: string) => unspanned(toAST(input));

describe("ast", () => {
  test("sigils and prefix desugar to calls", () => {
    expect(shape('"pets"*')).toEqual({
      type: "call",
      op: "anagram",
      args: [],
      recv: { type: "word", text: "pets", caps: false, quoted: true },
    });
    expect(shape("profit<")).toEqual(shape("profit.reverse"));
    expect(shape("<profit")).toEqual(shape("profit.reverse"));
    expect(shape("*profit")).toEqual(shape("profit*"));
    expect(shape("first:pets")).toEqual(shape("pets.first"));
  });

  test("words", () => {
    expect(shape("Asian  language")).toEqual({
      type: "word",
      text: "Asian language",
      caps: false,
      quoted: false,
    });
    expect(shape("tree trunk's")).toMatchObject({ text: "tree trunk's" });
    expect(shape("LOG")).toMatchObject({ caps: true, quoted: false });
    expect(shape('"tad"')).toMatchObject({ caps: false, quoted: true });
  });

  test("quotes hold punctuation and digits", () => {
    for (const text of [
      "mine, informally",
      "Cornell's",
      "1150",
      "$1000",
      "Québécois",
      "second-rate",
    ]) {
      expect(shape(`"${text}"`)).toMatchObject({ type: "word", text });
    }
  });

  test("binary operators", () => {
    expect(shape("a in b")).toMatchObject({
      type: "binary",
      op: "in",
      left: { text: "a" },
      right: { text: "b" },
    });
    expect(shape("a - b")).toMatchObject({ op: "-" });
    expect(shape("a | b")).toMatchObject({ op: "|" });
    expect(shape("a + b in c")).toMatchObject({
      op: "+",
      right: { op: "in" },
    });
  });

  test.each([
    "a + b - c",
    "a - b + c",
    "a in b in c",
    "a in b around c",
    "a + b from c",
    "a from b from c",
  ])("illegal associativity throws: %s", (q) => {
    expect(() => toAST(q)).toThrow(/parens/);
  });

  test.each([
    "(a + b) - c",
    "a + (b - c)",
    "a + b + c",
    "a - b - c",
    "(a in b) in c",
  ])("allowed associativity okay: %s", (q) => {
    expect(() => toAST(q)).not.toThrow();
  });

  test("slices", () => {
    expect(shape('"gems"[:2]')).toMatchObject({
      type: "slice",
      selection: { kind: "range", start: null, stop: 2, step: null },
    });
    expect(shape("x[1::2]")).toMatchObject({
      selection: { kind: "range", start: 1, stop: null, step: 2 },
    });
    expect(shape("x[1, -1]")).toMatchObject({
      selection: { kind: "at", indices: [1, -1] },
    });
    expect(shape("x[[1]]")).toMatchObject({
      type: "each",
      recv: { text: "x" },
      body: {
        type: "slice",
        recv: { type: "hole" },
        selection: { kind: "at", indices: [1] },
      },
    });
    expect(shape("x[[.heart<]]")).toMatchObject({
      type: "each",
      body: {
        type: "call",
        op: "reverse",
        recv: { type: "call", op: "heart", recv: { type: "hole" } },
      },
    });
    expect(shape("x[(n-1)//2 : n/2]")).toMatchObject({
      selection: {
        start: {
          op: "//",
          left: { op: "-", left: "n", right: 1 },
          right: 2,
        },
        stop: { op: "/", left: "n", right: 2 },
      },
    });
    expect(shape('"friend"![2, 5]')).toMatchObject({
      type: "slice",
      mode: "delete",
      selection: { kind: "at", indices: [2, 5] },
    });
    expect(shape('[:2]"gems"')).toMatchObject({
      type: "slice",
      mode: "keep",
      recv: { text: "gems" },
      selection: { kind: "range", stop: 2 },
    });
    expect(shape("![1, -1]x")).toMatchObject({ mode: "delete" });
    // Postfix binds tighter than prefix.
    expect(shape("[1]x[2:]")).toMatchObject({
      selection: { indices: [1] },
      recv: { type: "slice", selection: { kind: "range", start: 2 } },
    });
    expect(shape("x[-n]")).toMatchObject({
      selection: { indices: [{ op: "-", left: 0, right: "n" }] },
    });
  });

  test.each([
    "pets +",
    "pets.",
    "(pets",
    '"pets',
    "pets ! dogs",
    "pets _",
    "",
    "x[m]",
  ])("syntax error throws: %j", (q) => {
    expect(() => toAST(q)).toThrow(DslError);
  });

  test.each([
    ["pai kia.heartless", { from: 0, to: 7 }],
    ["pai kia?", { from: 0, to: 7 }],
    ["pai kia*", { from: 0, to: 7 }],
    ["torrid news[[1]]", { from: 0, to: 11 }],
    ["x + big cat[1]", { from: 4, to: 11 }],
    ["secondHalf:the people", { from: 11, to: 21 }],
    ["*tad pole", { from: 1, to: 9 }],
    ["![1]big cat", { from: 4, to: 11 }],
    ["TO KEEP UP.curtail", { from: 0, to: 10 }],
  ])(
    "a prefix or postfix op on a multi-word phrase needs parens: %j",
    (q, span) => {
      expect(() => toAST(q)).toThrow(
        expect.objectContaining({ constructor: DslError, span }),
      );
    },
  );

  test.each([
    "(pai kia).heartless",
    '"torrid news"[[1]]',
    "secondHalf:(the + people + present)",
    "rice cake - heavy",
    "x.replace(big cat, dog)",
  ])("grouped or infix: %j", (q) => {
    expect(() => toAST(q)).not.toThrow();
  });

  test.each([
    ["x[0]", { from: 2, to: 3 }],
    ["x[1, 0]", { from: 5, to: 6 }],
    ["x[0:2]", { from: 2, to: 3 }],
    ["x[:-0]", { from: 3, to: 5 }],
    ["[0]x", { from: 1, to: 2 }],
  ])("indices start at 1: %j", (q, span) => {
    expect(() => toAST(q)).toThrow(
      expect.objectContaining({ message: "indices start at 1", span }),
    );
  });

  test("errors carry spans", () => {
    expect(() => toAST("pets + (dogs")).toThrow(
      expect.objectContaining({ span: { from: 12, to: 12 } }),
    );
    expect(() => toAST("pets + _(a!)")).toThrow(
      expect.objectContaining({ span: { from: 7, to: 12 } }),
    );
  });

  test("spans", () => {
    expect(toAST("pets.first + on")).toMatchObject({
      span: { from: 0, to: 15 },
      left: { span: { from: 0, to: 10 }, recv: { span: { from: 0, to: 4 } } },
      right: { span: { from: 13, to: 15 } },
    });
  });

  test("args", () => {
    expect(shape("x.drop(1, 2, -1)")).toMatchObject({
      op: "drop",
      args: [
        { type: "num", value: 1 },
        { type: "num", value: 2 },
        { type: "num", value: -1 },
      ],
    });
  });
});

describe("patterns", () => {
  test.each([
    ["7", "^.{7}$"],
    ["5 5", "^.{5}.{5}$"],
    ["3,5", "^.{3}.{5}$"],
    ["5-3", "^.{5}.{3}$"],
    ["??A???", "^..A...$"],
    ["2a3", "^.{2}A.{3}$"],
    ["?? A.??", "^..A...$"],
  ])("_(%s)", (input, pattern) => {
    expect(patternToRegex(input)).toBe(pattern);
    expect(shape(`_(${input})`)).toEqual({ type: "pattern", pattern });
  });

  test("plain _ has no pattern", () => {
    expect(shape("_")).toEqual({ type: "pattern", pattern: null });
  });

  test.each(["", "2_3", "a*"])("bad pattern throws: _(%s)", (input) => {
    expect(() => toAST(`_(${input})`)).toThrow();
  });

  test("a pattern is one token", () => {
    expect(shape("x = _(??A???)")).toMatchObject({
      right: { type: "pattern", pattern: "^..A...$" },
    });
  });
});
