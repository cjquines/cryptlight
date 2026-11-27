import { describe, expect, test } from "vitest";
import { patternToRegex, toAST } from "./ast.js";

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
    expect(shape("pets*")).toEqual({
      type: "call",
      op: "anagram",
      args: [],
      recv: { type: "word", text: "pets", caps: false },
    });
    expect(shape("profit<")).toEqual(shape("profit.reverse"));
    expect(shape("<profit")).toEqual(shape("profit.reverse"));
    expect(shape("*profit")).toEqual(shape("profit*"));
    expect(shape("head:pets")).toEqual(shape("pets.head"));
  });

  test("words", () => {
    expect(shape("Asian  language")).toEqual({
      type: "word",
      text: "Asian language",
      caps: false,
    });
    expect(shape("tree trunk's")).toMatchObject({ text: "tree trunk's" });
    expect(shape("LOG")).toMatchObject({ caps: true });
    expect(shape('"TREE TRUNK\'S"')).toMatchObject({ caps: true });
    expect(shape("Log")).toMatchObject({ caps: false });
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

  test.each(["pets +", "pets.", "(pets", '"pets', "pets ! dogs", "pets _", ""])(
    "syntax error throws instead of recovering: %j",
    (q) => {
      expect(() => toAST(q)).toThrow();
    },
  );

  test("spans", () => {
    expect(toAST("pets.head + in")).toMatchObject({
      span: { from: 0, to: 14 },
      recv: { span: { from: 0, to: 9 }, recv: { span: { from: 0, to: 4 } } },
      args: [{ expr: { span: { from: 12, to: 14 } } }],
    });
  });

  test("args", () => {
    expect(shape("x.select(0, 2, 4)")).toMatchObject({
      op: "select",
      args: [
        { type: "num", value: 0 },
        { type: "num", value: 2 },
        { type: "num", value: 4 },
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
    expect(shape(`_(${input})`)).toEqual({ type: "any", pattern });
  });

  test("plain _ has no pattern", () => {
    expect(shape("_")).toEqual({ type: "any", pattern: null });
  });

  test.each(["", "2_3", "a*"])("bad pattern throws: _(%s)", (input) => {
    expect(() => toAST(`_(${input})`)).toThrow();
  });

  test("a pattern is one token", () => {
    expect(shape("x = _(??A???)")).toMatchObject({
      right: { type: "any", pattern: "^..A...$" },
    });
  });
});
