import { beforeAll, describe, expect, test } from "vitest";
import type { Node } from "../node.js";
import { Wordset } from "../wordset.js";
import { toAST } from "./ast.js";
import { lower, query } from "./dsl.js";

/** Each word in `input`'s lowering, as `TEXT` (literal) or `text?` (lookup). */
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
  visit(lower(toAST(input)));
  return out;
}

describe("lower", () => {
  test("a plain word at the top or beside = is a lookup", () => {
    expect(words("fruits")).toEqual(["fruits?"]);
    expect(words("apple = fruits")).toEqual(["apple?", "fruits?"]);
  });

  test("caps forces a literal, ? forces a lookup", () => {
    expect(words("LOG")).toEqual(["LOG"]);
    // = puts the cheaper side first.
    expect(words("_ + LOG = TAGALOG")).toEqual(["TAGALOG", "LOG"]);
    expect(words("pets?.head")).toEqual(["pets?"]);
  });

  test("ops have their own defaults", () => {
    expect(words("pets.head")).toEqual(["PETS"]);
    expect(words("pets*")).toEqual(["PETS"]);
    expect(words("profit<")).toEqual(["profit?"]);
    expect(words("apps.around(laze)")).toEqual(["apps?", "laze?"]);
  });

  test("+ passes along the default of where it is", () => {
    expect(words("weight + time period")).toEqual(["weight?", "time period?"]);
    expect(words("(apostle + second rate?)*")).toEqual([
      "APOSTLE",
      "second rate?",
    ]);
    expect(words("prefix:shivering + tree trunk = Asian language")).toEqual([
      "asian language?",
      "SHIVERING",
      "tree trunk?",
    ]);
    expect(words('*("opens menus" + often.prefix) + confused')).toEqual([
      "OPENS MENUS",
      "OFTEN",
      "confused?",
    ]);
  });

  test("delete's receiver inherits", () => {
    expect(words("(relaxes + opens.delete(often[0]))*")).toEqual([
      "RELAXES",
      "OPENS",
      "OFTEN",
    ]);
    expect(words("Drain.delete(energy)")).toEqual(["drain?", "energy?"]);
  });

  test("ids are spans", () => {
    expect(lower(toAST("pets.head"))).toEqual({
      id: "0-9",
      op: "select",
      indices: [0],
      children: [{ id: "0-4", op: "literal", text: "pets" }],
    });
  });

  test("= materializes the cheaper side", () => {
    const sides = (input: string) => {
      const node = lower(toAST(input));
      return node.op === "intersect" ? node.children.map((c) => c.op) : [];
    };
    expect(sides("tad* = escort")).toEqual(["synonym", "anagram"]);
    expect(sides("escort = tad*")).toEqual(["synonym", "anagram"]);
  });

  test("= _(pattern) matches the other side against the pattern", () => {
    expect(lower(toAST("x = _(5 5)"))).toEqual({
      id: "0-10",
      op: "match",
      pattern: "^.{5}.{5}$",
      children: [{ id: "0-1", op: "synonym", text: "x" }],
    });
    expect(lower(toAST("_(??A???) = x"))).toMatchObject({
      op: "match",
      children: [{ op: "synonym" }],
    });
    // Left-associative, so the pattern wraps the definition and wordplay.
    expect(lower(toAST("escort = tad* = _(6)"))).toMatchObject({
      op: "match",
      pattern: "^.{6}$",
      children: [{ op: "intersect" }],
    });
    expect(lower(toAST("x = _"))).toMatchObject({
      op: "match",
      pattern: "^.*$",
      children: [{ op: "synonym" }],
    });
  });

  test("_(pattern) elsewhere is a match around any", () => {
    expect(lower(toAST("_(4) + LOG"))).toMatchObject({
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
    expect(() => query("pets.head(3)")).toThrow(/expects 0/);
    expect(() => query("pets.alternate(2)")).toThrow(/offset of 0 or 1/);
    expect(() => query("(pets + dogs)?")).toThrow(/lookup/);
  });
});

describe("query", () => {
  beforeAll(() => {
    Wordset.load({
      wordlist: { test: 5, word: 5 },
      abbreviations: ["about A 50 C 50 CA 107 IS 2 OF 5 ON 94 RE 53"],
    });
  });

  test("head/tail and index lower to select", async () => {
    expect(await query("pets.head").all()).toEqual([
      expect.objectContaining({ words: ["P"], description: "P_" }),
    ]);
    expect(await query("might[-1]").all()).toEqual([
      expect.objectContaining({ words: ["T"], description: "_T" }),
    ]);
    const joined = async (input: string) =>
      (await query(input).all()).map((d) => d.joined);
    expect(await joined("pets[0]")).toEqual(await joined("pets.head"));
  });

  test("around and inside are the two containment directions", async () => {
    expect(await query("APPS.around(LAZE)").all()).toEqual([
      expect.objectContaining({
        words: ["ALAZEPPS"],
        description: "A(LAZE)PPS",
      }),
      expect.objectContaining({
        words: ["APLAZEPS"],
        description: "AP(LAZE)PS",
      }),
      expect.objectContaining({
        words: ["APPLAZES"],
        description: "APP(LAZE)S",
      }),
    ]);
    expect(await query("APPS.inside(LAZE)").all()).toEqual([
      expect.objectContaining({
        words: ["LAPPSAZE"],
        description: "L(APPS)AZE",
      }),
      expect.objectContaining({
        words: ["LAAPPSZE"],
        description: "LA(APPS)ZE",
      }),
      expect.objectContaining({
        words: ["LAZAPPSE"],
        description: "LAZ(APPS)E",
      }),
    ]);
  });
});
