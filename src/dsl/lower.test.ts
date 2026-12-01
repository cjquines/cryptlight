import { beforeAll, describe, expect, test } from "vitest";
import type { Node } from "../node.js";
import { Wordset } from "../wordset.js";
import { DslError, toAST } from "./ast.js";
import { lower, query } from "./dsl.js";

const lowered = (input: string) => lower(toAST(input)).node;
const warnings = (input: string) =>
  lower(toAST(input)).warnings.map((w) => w.code);

/** Lower an input word to either literal or synonym. */
function words(input: string): string[] {
  const out: string[] = [];
  const visit = (node: Node) => {
    if (node.op === "literal") {
      out.push(node.text.toUpperCase());
    } else if (node.op === "synonym") {
      out.push(`${node.text.toLowerCase()}?`);
    } else if ("children" in node) {
      node.children.forEach(visit);
    }
  };
  visit(lowered(input));
  return out;
}

describe("lower", () => {
  test("bare words are synonyms; quotes and caps are literals", () => {
    expect(words("weight + time period")).toEqual(["weight?", "time period?"]);
    expect(words('"tad"* + LOG')).toEqual(["TAD", "LOG"]);
    expect(words("profit<")).toEqual(["profit?"]);
  });

  test("? forces a synonym, even on quoted or caps words", () => {
    expect(words('"mine, informally"? + brilliance')).toEqual([
      "mine, informally?",
      "brilliance?",
    ]);
    expect(words("NASA?")).toEqual(["nasa?"]);
  });

  test("in, -, and | lower to insert, delete, and union", () => {
    expect(lowered("a in b")).toMatchObject({
      op: "insert",
      children: [{ text: "b" }, { text: "a" }],
    });
    expect(lowered("a - b")).toMatchObject({
      op: "delete",
      children: [{ text: "a" }, { text: "b" }],
    });
    expect(lowered("b around a")).toMatchObject({
      op: "insert",
      children: [{ text: "b" }, { text: "a" }],
    });
    expect(lowered("b from a")).toMatchObject({
      op: "delete",
      children: [{ text: "a" }, { text: "b" }],
    });
    expect(lowered("a | b | (c | d)")).toMatchObject({
      op: "union",
      children: [{ text: "a" }, { text: "b" }, { text: "c" }, { text: "d" }],
    });
  });

  test("named positional ops", () => {
    expect(lowered("x.first")).toMatchObject({ op: "select", indices: [0] });
    expect(lowered("x.behead")).toMatchObject({ op: "remove", indices: [0] });
    expect(lowered("x.ends")).toMatchObject({ op: "select", indices: [0, -1] });
    expect(lowered("x.inner")).toMatchObject({
      op: "remove",
      indices: [0, -1],
    });
    expect(lowered("x.evens")).toMatchObject({ op: "alternate", offset: 1 });
    expect(lowered("x.core")).toMatchObject({ op: "centers" });
    expect(lowered("x.gut")).toMatchObject({ op: "ends" });
    expect(lowered("x.hidden")).toMatchObject({ op: "substring" });
    expect(lowered("x.heartless")).toMatchObject({
      op: "slice",
      mode: "delete",
    });
    expect(lowered("x.rotate")).toMatchObject({ op: "rotate", shift: null });
    expect(lowered("x.rotate(2)")).toMatchObject({ op: "rotate", shift: 2 });
  });

  test("slices", () => {
    expect(lowered('"gems"[:2]')).toMatchObject({
      op: "slice",
      mode: "keep",
      selections: [{ kind: "range", start: null, stop: 2, step: null }],
    });
    expect(lowered("x[[1]]")).toMatchObject({
      op: "eachWord",
      body: {
        op: "slice",
        selections: [{ kind: "at", indices: [1] }],
        children: [{ op: "hole" }],
      },
      children: [{ op: "synonym", text: "x" }],
    });
    expect(lowered("x[[.heart<]]")).toMatchObject({
      op: "eachWord",
      body: {
        op: "reverse",
        children: [{ op: "slice", children: [{ op: "hole" }] }],
      },
    });
  });

  test("ids are spans", () => {
    expect(lowered('"pets".first')).toEqual({
      id: "0-12",
      op: "select",
      indices: [0],
      children: [{ id: "0-6", op: "literal", text: "pets" }],
    });
  });

  test("= materializes the cheaper side", () => {
    const sides = (input: string) => {
      const node = lowered(input);
      return node.op === "intersect" ? node.children.map((c) => c.op) : [];
    };
    expect(sides('"tad"* = escort')).toEqual(["synonym", "anagram"]);
    expect(sides('escort = "tad"*')).toEqual(["synonym", "anagram"]);
  });

  test("= _(pattern) matches the other side against the pattern", () => {
    expect(lowered("x = _(5 5)")).toEqual({
      id: "0-10",
      op: "match",
      pattern: "^.{5}.{5}$",
      children: [{ id: "0-1", op: "synonym", text: "x" }],
    });
    expect(lowered('escort = "tad"* = _(6)')).toMatchObject({
      op: "match",
      pattern: "^.{6}$",
      children: [{ op: "intersect" }],
    });
    expect(lowered("x = _")).toMatchObject({
      op: "match",
      pattern: "^.*$",
      children: [{ op: "synonym" }],
    });
  });

  test("_(pattern) elsewhere is a match around any", () => {
    expect(lowered("_(4) + LOG")).toMatchObject({
      op: "concat",
      children: [
        {
          id: "0-4",
          op: "match",
          pattern: "^.{4}$",
          children: [{ id: "0-4/any", op: "any" }],
        },
        { op: "literal" },
      ],
    });
  });

  test("bad ops and args throw", () => {
    expect(() => query("pets.nope")).toThrow(/unknown op/);
    expect(() => query("pets.first(3)")).toThrow(/expects 0/);
    expect(() => query("pets.rotate(1, 2)")).toThrow(/0 or 1/);
    expect(() => query("(pets + dogs)?")).toThrow(/synonym/);
    expect(() => query("pets.around(dogs)")).toThrow(/syntax error/);
  });
});

describe("warnings", () => {
  test("bare words where literals are expected", () => {
    expect(warnings("tad*")).toEqual(["bare-in-literal-position"]);
    expect(warnings("unbroken chain.hidden")).toEqual([
      "bare-in-literal-position",
    ]);
    expect(warnings("x[0]")).toEqual(["bare-in-literal-position"]);
    expect(warnings("finish.first")).toEqual(["bare-in-literal-position"]);
    expect(warnings("torrid news[[.heart]]")).toEqual([
      "bare-in-literal-position",
    ]);
  });

  test("no warning when marked, or where synonyms are common", () => {
    expect(warnings('"tad"*')).toEqual([]);
    expect(warnings("TAD*")).toEqual([]);
    expect(warnings("tad?*")).toEqual([]);
    expect(warnings("profit<")).toEqual([]);
    expect(warnings("noble.behead")).toEqual([]);
    expect(warnings("rice cake - heavy")).toEqual([]);
  });

  test("a literal as the whole query", () => {
    expect(warnings('"tad"')).toEqual(["literal-at-top"]);
    expect(warnings('escort = "tad"')).toEqual(["literal-at-top"]);
    expect(warnings('"tad" + profit')).toEqual([]);
  });

  test.each([
    ["pets + dogs.nope", { from: 7, to: 16 }],
    ["pets + dogs.head(3)", { from: 7, to: 19 }],
    ["(pets + dogs)? + cats", { from: 0, to: 14 }],
  ])("errors carry the span of the bad call: %j", (input, span) => {
    expect(() => lower(toAST(input))).toThrow(
      expect.objectContaining({ constructor: DslError, span }),
    );
  });
});

describe("query", () => {
  beforeAll(() => {
    Wordset.load({
      wordlist: { test: 5, word: 5 },
      abbreviations: ["about A 50 C 50 CA 107 IS 2 OF 5 ON 94 RE 53"],
    });
  });

  const joined = async (input: string) =>
    (await query(input).all()).map((d) => d.joined);

  test("query works", async () => {
    expect(await joined('"rebel".heartless')).toEqual(["REEL"]);
    expect(await joined('"deviant".inner<')).toEqual(["NAIVE"]);
    expect(await joined('"shrieked".half<')).toContain("DEKE");
    expect(await joined('"agogo".evens')).toEqual(["GG"]);
    expect(await joined('"tsar".rotate(2)')).toEqual(["ARTS"]);
    expect(await joined('"more".half in "salzburg".ends')).toEqual([
      "SMOG",
      "SREG",
    ]);
    expect(await joined('"friend".drop(2, 5)')).toEqual(["FREN"]);
    expect(await joined('"pine elm yew"[[1]]')).toEqual(["ILE"]);
    expect(await joined('"any major tycoons"[[.heart]]')).toEqual(["NJO"]);
    expect(await joined('"torrid news"[[.heart]]<')).toEqual(["WERR"]);
    expect(await joined('"shrieked".secondHalf<')).toEqual(["DEKE"]);
    expect(await joined('"deviant".firstHalf')).toEqual(["DEV", "DEVI"]);
  });

  test("in works", async () => {
    expect(await query('"us" in "claim"').all()).toEqual([
      expect.objectContaining({ description: "C(US)LAIM" }),
      expect.objectContaining({ description: "CL(US)AIM" }),
      expect.objectContaining({ description: "CLA(US)IM" }),
      expect.objectContaining({ description: "CLAI(US)M" }),
    ]);
  });

  test("first is both whole and mapped", async () => {
    expect(await joined('"giant cave".first')).toEqual(["GC", "G"]);
  });
});
