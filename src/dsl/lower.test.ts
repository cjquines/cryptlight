import { beforeAll, describe, expect, test } from "vitest";
import type { Node } from "../node.js";
import { Wordset } from "../wordset.js";
import { DslError, toAST } from "./ast.js";
import { lower, query } from "./dsl.js";

const lowered = (input: string) => lower(toAST(input)).node;

/** Lower, then drop the default word-like filter on the answer, if any. */
function unwrapped(input: string): Node {
  const node = lowered(input);
  return node.op === "wordlike" && node.id.endsWith("/wordlike")
    ? node.children[0]
    : node;
}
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
  visit(unwrapped(input));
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
    expect(unwrapped("a in b")).toMatchObject({
      op: "insert",
      children: [{ text: "b" }, { text: "a" }],
    });
    expect(unwrapped("a - b")).toMatchObject({
      op: "delete",
      children: [{ text: "a" }, { text: "b" }],
    });
    expect(unwrapped("b around a")).toMatchObject({
      op: "insert",
      children: [{ text: "b" }, { text: "a" }],
    });
    expect(unwrapped("b from a")).toMatchObject({
      op: "delete",
      children: [{ text: "a" }, { text: "b" }],
    });
    expect(unwrapped("a | b | (c | d)")).toMatchObject({
      op: "union",
      children: [{ text: "a" }, { text: "b" }, { text: "c" }, { text: "d" }],
    });
  });

  test("named positional ops", () => {
    expect(unwrapped("x.first")).toMatchObject({ op: "select", indices: [0] });
    expect(unwrapped("x.behead")).toMatchObject({ op: "remove", indices: [0] });
    expect(unwrapped("x.ends")).toMatchObject({
      op: "select",
      indices: [0, -1],
    });
    expect(unwrapped("x.inner")).toMatchObject({
      op: "remove",
      indices: [0, -1],
    });
    expect(unwrapped("x.evens")).toMatchObject({ op: "alternate", offset: 1 });
    expect(unwrapped("x.core")).toMatchObject({ op: "centers" });
    expect(unwrapped("x.gut")).toMatchObject({ op: "ends" });
    expect(unwrapped("x.hidden")).toMatchObject({ op: "substring" });
    expect(unwrapped("x.heartless")).toMatchObject({
      op: "slice",
      mode: "delete",
    });
    expect(unwrapped("x.rotate")).toMatchObject({ op: "rotate", shift: null });
    expect(unwrapped("x.rotate(2)")).toMatchObject({ op: "rotate", shift: 2 });
  });

  test("slices", () => {
    expect(unwrapped('"gems"[:2]')).toMatchObject({
      op: "slice",
      mode: "keep",
      selections: [{ kind: "range", start: null, stop: 2, step: null }],
    });
    expect(unwrapped("x[[1]]")).toMatchObject({
      op: "eachWord",
      body: {
        op: "slice",
        selections: [{ kind: "at", indices: [1] }],
        children: [{ op: "hole" }],
      },
      children: [{ op: "synonym", text: "x" }],
    });
    expect(unwrapped("x[[.heart<]]")).toMatchObject({
      op: "eachWord",
      body: {
        op: "reverse",
        children: [{ op: "slice", children: [{ op: "hole" }] }],
      },
    });
  });

  test("ids are spans", () => {
    expect(unwrapped('"pets".first')).toEqual({
      id: "0-12",
      op: "select",
      indices: [0],
      children: [{ id: "0-6", op: "literal", text: "pets" }],
    });
  });

  test("= materializes the cheaper side", () => {
    const sides = (input: string) => {
      const node = unwrapped(input);
      return node.op === "intersect" ? node.children.map((c) => c.op) : [];
    };
    expect(sides('"tad"* = escort')).toEqual(["synonym", "anagram"]);
    expect(sides('escort = "tad"*')).toEqual(["synonym", "anagram"]);
  });

  test("the answer must be word-like by default", () => {
    expect(lowered('"tad"* around <profit')).toMatchObject({
      id: "0-21/wordlike",
      op: "wordlike",
      children: [{ id: "0-21", op: "insert" }],
    });
    expect(lowered('escort = "tad"*')).toMatchObject({
      op: "wordlike",
      children: [{ op: "intersect" }],
    });
  });

  test("= _(pattern) matches the other side, and checks the wordlist", () => {
    expect(lowered("x = _(5 5)")).toEqual({
      id: "0-10",
      op: "match",
      pattern: "^.{5}.{5}$",
      children: [
        {
          id: "0-10/intersect",
          op: "intersect",
          children: [
            { id: "0-1", op: "synonym", text: "x" },
            { id: "4-10", op: "wordlist" },
          ],
        },
      ],
    });
    expect(lowered('escort = "tad"* = _(6)')).toMatchObject({
      op: "match",
      pattern: "^.{6}$",
      children: [
        {
          op: "intersect",
          children: [{ op: "intersect" }, { op: "wordlist" }],
        },
      ],
    });
    expect(lowered("x = _")).toEqual({
      id: "0-5",
      op: "intersect",
      children: [
        { id: "0-1", op: "synonym", text: "x" },
        { id: "4-5", op: "wordlist" },
      ],
    });
  });

  test("= _(pattern)? matches the other side, and nothing else", () => {
    expect(lowered("x = _(5 5)?")).toEqual({
      id: "0-11",
      op: "match",
      pattern: "^.{5}.{5}$",
      children: [{ id: "0-1", op: "synonym", text: "x" }],
    });
    expect(lowered("_? = x")).toEqual({
      id: "0-6",
      op: "match",
      pattern: "^.*$",
      children: [{ id: "5-6", op: "synonym", text: "x" }],
    });
  });

  test("_ alone is a wordlist word; _? is any string", () => {
    expect(lowered("_(7)")).toEqual({
      id: "0-4",
      op: "match",
      pattern: "^.{7}$",
      children: [{ id: "0-4/wordlist", op: "wordlist" }],
    });
    expect(lowered("_?")).toEqual({ id: "0-2", op: "any", length: [0, null] });
  });

  test("_ and _? inside wordplay", () => {
    expect(lowered('"ate" in _')).toMatchObject({
      op: "wordlike",
      children: [
        {
          op: "insert",
          children: [{ id: "9-10", op: "wordlist" }, { op: "literal" }],
        },
      ],
    });
    expect(unwrapped("_(4)? + LOG")).toMatchObject({
      op: "concat",
      children: [
        {
          id: "0-5",
          op: "match",
          pattern: "^.{4}$",
          children: [{ id: "0-5/any", op: "any" }],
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
    expect(warnings("(unbroken chain).hidden")).toEqual([
      "bare-in-literal-position",
    ]);
    expect(warnings("x[1]")).toEqual(["bare-in-literal-position"]);
    expect(warnings("finish.first")).toEqual(["bare-in-literal-position"]);
    expect(warnings("(torrid news)[[.heart]]")).toEqual([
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

  test("literals where synonyms are expected", () => {
    expect(warnings('"rein".homophone')).toEqual([
      "literal-in-synonym-position",
    ]);
    expect(warnings("homophone:REIN")).toEqual(["literal-in-synonym-position"]);
    expect(warnings("rain.homophone")).toEqual([]);
    expect(warnings('"rein"? .homophone')).toEqual([]);
  });

  test("a literal as the whole query", () => {
    expect(warnings('"tad"')).toEqual(["literal-at-top"]);
    expect(warnings('escort = "tad"')).toEqual(["literal-at-top"]);
    expect(warnings('"tad" + profit')).toEqual([]);
  });

  test.each([
    ["pets.drop(0)", { from: 0, to: 12 }],
    ["pets.replaceAt(0, x)", { from: 0, to: 20 }],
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

  /** Run a query without the default word-like filter on its answer. */
  const loose = (input: string) => query(`(${input}) = _?`).all();
  const joined = async (input: string) =>
    (await loose(input)).map((d) => d.joined);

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
    expect(await joined('"friend".drop(3, 6)')).toEqual(["FREN"]);
    expect(await joined('"friend".drop(-1)')).toEqual(["FRIEN"]);
    expect(await joined('"tsar".replaceAt(1, "b")')).toEqual(["BSAR"]);
    expect(await joined('"friend"![3, 6]')).toEqual(["FREN"]);
    expect(await joined('![2:-2]"deviant"')).toEqual(["DT"]);
    expect(await joined('"deviant"[2:-2]')).toEqual(["EVIAN"]);
    expect(await joined('"salzburg"[1, -1]')).toEqual(["SG"]);
    expect(await joined('"agogo"[2::2]')).toEqual(["GG"]);
    expect(await joined('[:2]"gems"')).toEqual(["GE"]);
    expect(await joined('"pine elm yew"[[2]]')).toEqual(["ILE"]);
    expect(await joined('"deviant".heart')).toEqual(["I"]);
    expect(await joined('"shrieked".heart')).toEqual(["IE"]);
    expect(await joined('"deviant".secondHalf')).toEqual(["IANT", "ANT"]);
    expect(await joined('"any major tycoons"[[.heart]]')).toEqual(["NJO"]);
    expect(await joined('"torrid news"[[.heart]]<')).toEqual(["WERR"]);
    expect(await joined('"shrieked".secondHalf<')).toEqual(["DEKE"]);
    expect(await joined('"deviant".firstHalf')).toEqual(["DEV", "DEVI"]);
  });

  test("in works", async () => {
    expect(await loose('"us" in "claim"')).toEqual([
      expect.objectContaining({ description: "C(US)LAIM" }),
      expect.objectContaining({ description: "CL(US)AIM" }),
      expect.objectContaining({ description: "CLA(US)IM" }),
      expect.objectContaining({ description: "CLAI(US)M" }),
    ]);
  });

  test("the answer is word-like unless _ says otherwise", async () => {
    expect((await query('"tset"<').all()).map((d) => d.joined)).toEqual([
      "TEST",
    ]);
    expect(await query('"stet"').all()).toEqual([]);
    expect((await query('"tset"< = _').all()).map((d) => d.joined)).toEqual([
      "TEST",
    ]);
    expect((await query('"stet" = _').all()).map((d) => d.joined)).toEqual([]);
    expect((await query('"stet" = _?').all()).map((d) => d.joined)).toEqual([
      "STET",
    ]);
  });

  test("_ in wordplay is a word", async () => {
    expect(
      (await query('"o" in _(4) = _(5)?').all()).map((d) => d.description),
    ).toContain("TES(O)T");
  });

  test("first is both whole and mapped", async () => {
    expect(await joined('"giant cave".first')).toEqual(["GC", "G"]);
  });
});
