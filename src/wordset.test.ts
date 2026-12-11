import { downloadWordsetData } from "#download";
import { beforeAll, describe, expect, test } from "vitest";
import * as AsyncIter from "./asyncIterable.js";
import { runAPITests } from "./testUtil.js";
import { Interval } from "./util.js";
import type { IndexExpr, Selection, SliceSpec } from "./node.js";
import { Wordset } from "./wordset.js";

describe("wordset", () => {
  beforeAll(async () => {
    if (runAPITests) {
      Wordset.load(await downloadWordsetData());
    } else {
      Wordset.load({
        wordlist: { test: 5, word: 5 },
        abbreviations: ["about A 50 C 50 CA 107 IS 2 OF 5 ON 94 RE 53"],
      });
    }
  });

  test("literal", async () => {
    expect(await Wordset.literal("hello world").all()).toEqual([
      expect.objectContaining({
        words: ["HELLO", "WORLD"],
        description: 'literal "hello world"',
      }),
    ]);
  });

  test("alternate", async () => {
    expect(await Wordset.literal("abc defgh ijk").alternate(0).all()).toEqual([
      expect.objectContaining({
        words: ["ACEGIK"],
        description: "AbC dEfGh IjK",
      }),
    ]);
    expect(await Wordset.literal("abc defgh ijk").alternate(1).all()).toEqual([
      expect.objectContaining({
        words: ["BDFHJ"],
        description: "aBc DeFgH iJk",
      }),
    ]);
    expect(
      await Wordset.literal("abcde")
        .alternate(0)
        .concat(Wordset.literal("x"))
        .all(),
    ).toEqual([
      expect.objectContaining({ words: ["ACE", "X"], description: "ACE+X" }),
    ]);
  });

  test("anagram", async () => {
    expect(await Wordset.literal("this").anagram().all()).toContainEqual(
      expect.objectContaining({
        words: ["SITH"],
        description: "SITH*",
      }),
    );
  });

  test("behead", async () => {
    expect(await Wordset.literal("this").behead().all()).toEqual([
      expect.objectContaining({ words: ["HIS"], description: "(-t)HIS" }),
      expect.objectContaining({ words: ["IS"], description: "(-th)IS" }),
      expect.objectContaining({ words: ["S"], description: "(-thi)S" }),
    ]);
  });

  test("centers", async () => {
    expect(await Wordset.literal("this").centers().all()).toEqual([
      expect.objectContaining({
        words: ["HI"],
        description: "_HI_",
      }),
    ]);
    expect(
      await Wordset.literal("abcdef ghijkl")
        .centers()
        .matches(/^.{6}$/),
    ).toEqual([
      expect.objectContaining({
        words: ["CD", "HIJK"],
        description: "_CD_ _HIJK_",
      }),
      expect.objectContaining({
        words: ["BCDE", "IJ"],
        description: "_BCDE_ _IJ_",
      }),
      expect.objectContaining({
        words: ["DEFGHI"],
        description: "_DEFGHI_",
      }),
    ]);
  });

  test("concat", async () => {
    expect(
      await Wordset.literal("this").concat(Wordset.literal("is")).all(),
    ).toEqual([
      expect.objectContaining({
        words: ["THIS", "IS"],
        description: "THIS+IS",
      }),
    ]);
    expect(
      await Wordset.literal("cat")
        .union(Wordset.literal("cab"))
        .concat(Wordset.literal("dog").union(Wordset.literal("dig")))
        .matches(/^CAT.O.$/),
    ).toEqual([
      expect.objectContaining({
        words: ["CAT", "DOG"],
        description: "CAT+DOG",
      }),
    ]);
  });

  test("curtail", async () => {
    expect(await Wordset.literal("this").curtail().all()).toEqual([
      expect.objectContaining({ words: ["THI"], description: "THI(-s)" }),
      expect.objectContaining({ words: ["TH"], description: "TH(-is)" }),
      expect.objectContaining({ words: ["T"], description: "T(-his)" }),
    ]);
  });

  test("curtail treats a phrase as one word", async () => {
    // "Giant cave, almost"
    expect(
      await Wordset.literal("giant cave")
        .curtail()
        .matches(/^.{8}$/),
    ).toEqual([
      expect.objectContaining({
        words: ["GIANTCAV"],
        description: "GIANTCAV(-e)",
      }),
    ]);
  });

  test("delete", async () => {
    expect(
      await Wordset.literal("this").delete(Wordset.literal("is")).all(),
    ).toEqual([
      expect.objectContaining({
        words: ["TH"],
        description: "TH(-is)",
      }),
    ]);

    expect(
      await Wordset.literal("abb").delete(Wordset.literal("ab")).all(),
    ).toEqual([
      expect.objectContaining({
        words: ["B"],
        description: "(-ab)B",
      }),
      expect.objectContaining({
        words: ["B"],
        description: "(-a)B(-b)",
      }),
    ]);
  });

  test("deleteAll", async () => {
    expect(
      await Wordset.literal("abaca").deleteAll(Wordset.literal("a")).all(),
    ).toEqual([
      expect.objectContaining({
        words: ["BC"],
        description: "(-a)B(-a)C(-a)",
      }),
    ]);

    expect(
      await Wordset.literal("caadaabr").deleteAll(Wordset.literal("aa")).all(),
    ).toEqual([
      expect.objectContaining({
        words: ["CDBR"],
        description: "C(-aa)D(-aa)BR",
      }),
    ]);

    expect(
      await Wordset.literal("abc").deleteAll(Wordset.literal("ac")).all(),
    ).toEqual([]);
  });

  test("ends", async () => {
    const result = await Wordset.literal("this").ends().all();

    expect(result).toContainEqual(
      expect.objectContaining({
        words: ["TS"],
        description: "T(-hi)S",
      }),
    );
    expect(result).toContainEqual(
      expect.objectContaining({
        words: ["TIS"],
        description: "T(-h)IS",
      }),
    );
    expect(result).not.toContainEqual(
      expect.objectContaining({
        words: ["TH"],
      }),
    );
  });

  test("insert", async () => {
    const result = await Wordset.literal("this")
      .insert(Wordset.literal("other"))
      .all();

    expect(result).toContainEqual(
      expect.objectContaining({
        words: ["TOTHERHIS"],
        description: "T(OTHER)HIS",
      }),
    );
    expect(result).toContainEqual(
      expect.objectContaining({
        words: ["THOTHERIS"],
        description: "TH(OTHER)IS",
      }),
    );
    expect(result).toContainEqual(
      expect.objectContaining({
        words: ["THIOTHERS"],
        description: "THI(OTHER)S",
      }),
    );
    expect(result).not.toContainEqual(
      expect.objectContaining({
        words: ["THISOTHER"],
      }),
    );
  });

  test("moveLetter", async () => {
    const results = await Wordset.literal("last").moveLetter().all();
    expect(results).toContainEqual(
      expect.objectContaining({
        words: ["SLAT"],
        description: "SLAT (s moved)",
      }),
    );
    expect(results.map((result) => result.joined)).not.toContain("LAST");
    expect(new Set(results.map((result) => result.joined)).size).toBe(
      results.length,
    );
  });

  test("overlap", async () => {
    expect(
      await Wordset.literal("responsive")
        .overlap(Wordset.literal("vely"))
        .all(),
    ).toEqual([
      expect.objectContaining({
        words: ["RESPONSIVELY"],
        description: "RESPONSIVE+VELY (ve shared)",
      }),
    ]);
    // Neither side may be swallowed whole.
    expect(
      await Wordset.literal("ab").overlap(Wordset.literal("abc")).all(),
    ).toEqual([]);
  });

  test("prefix", async () => {
    expect(await Wordset.literal("this").prefix().all()).toEqual([
      expect.objectContaining({ words: ["THI"], description: "THI_" }),
      expect.objectContaining({ words: ["TH"], description: "TH_" }),
      expect.objectContaining({ words: ["T"], description: "T_" }),
    ]);
    expect(
      await Wordset.literal("hello world")
        .prefix()
        .matches(/^.{3}$/),
    ).toEqual([
      expect.objectContaining({ words: ["H", "WO"], description: "H_ WO_" }),
      expect.objectContaining({ words: ["HE", "W"], description: "HE_ W_" }),
      expect.objectContaining({ words: ["HEL"], description: "HEL_" }),
    ]);
  });

  test("remove", async () => {
    expect(
      await Wordset.union([
        Wordset.literal("hello"),
        Wordset.literal("abc"),
        Wordset.literal("hello abc"),
        Wordset.literal("hello world"),
      ])
        .remove([0, -3, 4])
        .all(),
    ).toEqual([
      expect.objectContaining({
        words: ["EL"],
        description: "(-h)E(-l)L(-o)",
      }),
      // A phrase is also treated as one word.
      expect.objectContaining({
        words: ["ELLBC"],
        description: "(-h)ELL(-oa)BC",
      }),
      expect.objectContaining({
        words: ["EL", "OL"],
        description: "(-h)E(-l)L(-o) (-w)O(-r)L(-d)",
      }),
      expect.objectContaining({
        words: ["ELLWOLD"],
        description: "(-h)ELL(-o)WO(-r)LD",
      }),
    ]);
  });

  test("replace", async () => {
    expect(
      await Wordset.literal("hello world")
        .replace(
          Wordset.literal("e").union(Wordset.literal("o")),
          Wordset.literal("x").union(Wordset.literal("y")),
        )
        .all(),
    ).toEqual([
      expect.objectContaining({
        words: ["HXLLO", "WORLD"],
        description: "H(e→X)LLO WORLD",
      }),
      expect.objectContaining({ words: ["HYLLO", "WORLD"] }),
      // Each occurrence of O is replaced separately.
      expect.objectContaining({
        words: ["HELLX", "WORLD"],
        description: "HELL(o→X) WORLD",
      }),
      expect.objectContaining({
        words: ["HELLO", "WXRLD"],
        description: "HELLO W(o→X)RLD",
      }),
      expect.objectContaining({ words: ["HELLY", "WORLD"] }),
      expect.objectContaining({ words: ["HELLO", "WYRLD"] }),
    ]);
    expect(
      await Wordset.literal("that")
        .replace(Wordset.literal("t"), Wordset.literal("w"))
        .all(),
    ).toEqual([
      expect.objectContaining({ words: ["WHAT"], description: "(t→W)HAT" }),
      expect.objectContaining({ words: ["THAW"], description: "THA(t→W)" }),
    ]);
  });

  test("replaceAll", async () => {
    expect(
      await Wordset.literal("hello world")
        .replaceAll(
          Wordset.literal("l").union(Wordset.literal("o")),
          Wordset.literal("x").union(Wordset.literal("y")),
        )
        .all(),
    ).toEqual([
      expect.objectContaining({
        words: ["HEXXO", "WORXD"],
        description: "HE(l→X)(l→X)O WOR(l→X)D",
      }),
      expect.objectContaining({ words: ["HEYYO", "WORYD"] }),
      expect.objectContaining({ words: ["HELLX", "WXRLD"] }),
      expect.objectContaining({ words: ["HELLY", "WYRLD"] }),
    ]);
  });

  test("replaceAt", async () => {
    expect(
      await Wordset.literal("hello world")
        .replaceAt([0, -1], Wordset.literal("x").union(Wordset.literal("y")))
        .all(),
    ).toEqual([
      expect.objectContaining({
        words: ["XELLX", "XORLX"],
        description: "(h→X)ELL(o→X) (w→X)ORL(d→X)",
      }),
      expect.objectContaining({
        words: ["XELLOWORLX"],
        description: "(h→X)ELLOWORL(d→X)",
      }),
      expect.objectContaining({ words: ["YELLY", "YORLY"] }),
      expect.objectContaining({ words: ["YELLOWORLY"] }),
    ]);
  });

  test("rotate", async () => {
    const joined = async (w: Wordset) =>
      (await w.all()).map((result) => result.joined);
    expect(await joined(Wordset.literal("last").rotate())).toEqual([
      "ASTL",
      "STLA",
      "TLAS",
    ]);
    expect(await joined(Wordset.literal("tsar").rotate(2))).toEqual(["ARTS"]);
    expect(await joined(Wordset.literal("tops").rotate(-1))).toEqual(["STOP"]);
    expect(await joined(Wordset.literal("tops").rotate(4))).toEqual([]);
  });

  describe("slice", () => {
    const joined = async (w: Wordset) =>
      (await w.all()).map((result) => result.joined);
    const range = (
      start: IndexExpr | null,
      stop: IndexExpr | null,
      step: IndexExpr | null = null,
    ): Selection => ({ kind: "range", start, stop, step });
    const keep = (selections: Selection[]) =>
      ({ selections, mode: "keep" }) as const;

    test("1-based inclusive ranges", async () => {
      expect(
        await joined(Wordset.literal("gems").slice(keep([range(null, 2)]))),
      ).toEqual(["GE"]);
      expect(
        await joined(Wordset.literal("agogo").slice(keep([range(2, null, 2)]))),
      ).toEqual(["GG"]);
      expect(
        await joined(Wordset.literal("deviant").slice(keep([range(2, -2)]))),
      ).toEqual(["EVIAN"]);
      expect(
        await joined(Wordset.literal("deviant").slice(keep([range(-3, null)]))),
      ).toEqual(["ANT"]);
      expect(
        await joined(Wordset.literal("gems").slice(keep([range(-9, 9)]))),
      ).toEqual(["GEMS"]);
    });

    test("an index of 0 selects nothing", async () => {
      expect(
        await joined(
          Wordset.literal("gems").slice(keep([{ kind: "at", indices: [0] }])),
        ),
      ).toEqual([]);
      expect(
        await joined(Wordset.literal("gems").slice(keep([range(0, 2)]))),
      ).toEqual([]);
    });

    test("listed indices", async () => {
      expect(
        await joined(
          Wordset.literal("salzburg").slice(
            keep([{ kind: "at", indices: [1, -1] }]),
          ),
        ),
      ).toEqual(["SG"]);
    });

    test("n/2 gives both roundings, n//2 floors", async () => {
      const half: IndexExpr = { op: "/", left: "n", right: 2 };
      const floor: IndexExpr = { op: "//", left: "n", right: 2 };

      expect(
        await joined(
          Wordset.literal("deviant").slice(keep([range(null, half)])),
        ),
      ).toEqual(["DEV", "DEVI"]);
      expect(
        await joined(Wordset.literal("more").slice(keep([range(null, half)]))),
      ).toEqual(["MO"]);
      expect(
        await joined(
          Wordset.literal("deviant").slice(keep([range(null, floor)])),
        ),
      ).toEqual(["DEV"]);
    });

    test("delete mode", async () => {
      expect(
        await Wordset.literal("rebel")
          .slice({ selections: [range(3, 3)], mode: "delete" })
          .all(),
      ).toEqual([
        expect.objectContaining({ words: ["REEL"], description: "RE(-b)EL" }),
      ]);
    });

    test("slices the whole phrase", async () => {
      const second = keep([{ kind: "at", indices: [2] }]);
      expect(
        await joined(Wordset.literal("pine elm yew").slice(second)),
      ).toEqual(["I"]);
    });
  });

  test("eachWord", async () => {
    const second: SliceSpec = {
      selections: [{ kind: "at", indices: [2] }],
      mode: "keep",
    };
    expect(
      await Wordset.literal("pine elm yew")
        .eachWord((w) => w.slice(second))
        .all(),
    ).toEqual([
      expect.objectContaining({
        words: ["I", "L", "E"],
        description: "_I_ _L_ _E_",
      }),
    ]);
    expect(
      (
        await Wordset.literal("ab cd")
          .eachWord((w) => w.reverse())
          .all()
      ).map((d) => d.joined),
    ).toEqual(["BADC"]);
  });

  test("reverse", async () => {
    expect(await Wordset.literal("this").reverse().all()).toEqual([
      expect.objectContaining({
        words: ["SIHT"],
        description: "SIHT<",
      }),
    ]);
  });

  test("select", async () => {
    expect(
      await Wordset.union([
        Wordset.literal("hello"),
        Wordset.literal("abc"),
        Wordset.literal("hello abc"),
        Wordset.literal("hello world"),
      ])
        .select([0, -3, 4])
        .all(),
    ).toEqual([
      expect.objectContaining({
        words: ["HLO"],
        description: "H_L_O",
      }),
      // A phrase is also treated as one word.
      expect.objectContaining({ words: ["HOA"], description: "H_OA_" }),
      expect.objectContaining({
        words: ["HLO", "WRD"],
        description: "H_L_O W_R_D",
      }),
      expect.objectContaining({ words: ["HOR"], description: "H_O_R_" }),
    ]);
    expect(
      await Wordset.literal("alpha bravo charlie")
        .select([0])
        .concat(Wordset.literal("x"))
        .matches(/^.{4}$/),
    ).toEqual([
      expect.objectContaining({
        words: ["A", "B", "C", "X"],
        description: "ABC+X",
      }),
    ]);
  });

  test("spoonerism", async () => {
    expect(await Wordset.literal("boat shoe").spoonerism().all()).toEqual([
      expect.objectContaining({
        words: ["SHOAT", "BOE"],
        description: "SHOAT BOE (spoonerism of BOAT SHOE)",
      }),
      expect.objectContaining({ words: ["SOAT", "BHOE"] }),
    ]);
    expect(await Wordset.literal("single").spoonerism().all()).toEqual([]);
  });

  test("substring", async () => {
    const result = await Wordset.literal("bath isl and").substring().all();

    expect(result).toContainEqual(
      expect.objectContaining({
        words: ["BA"],
        description: "BA_",
      }),
    );
    expect(result).toContainEqual(
      expect.objectContaining({
        words: ["THIS"],
        description: "_TH IS_",
      }),
    );
    expect(result).toContainEqual(
      expect.objectContaining({
        words: ["THISLAN"],
        description: "_TH ISL AN_",
      }),
    );
  });

  test("suffix", async () => {
    expect(await Wordset.literal("this").suffix().all()).toEqual([
      expect.objectContaining({ words: ["HIS"], description: "_HIS" }),
      expect.objectContaining({ words: ["IS"], description: "_IS" }),
      expect.objectContaining({ words: ["S"], description: "_S" }),
    ]);
    expect(
      await Wordset.literal("hello world")
        .suffix()
        .matches(/^.{3}$/),
    ).toEqual([
      expect.objectContaining({ words: ["O", "LD"], description: "_O _LD" }),
      expect.objectContaining({ words: ["LO", "D"], description: "_LO _D" }),
      expect.objectContaining({ words: ["RLD"], description: "_RLD" }),
    ]);
  });

  test("intersect, union", async () => {
    expect(
      await Wordset.intersect([
        Wordset.literal("hello").union(Wordset.literal("world")),
        Wordset.literal("world").union(Wordset.literal("peace")),
      ]).all(),
    ).toEqual([
      expect.objectContaining({
        words: ["WORLD"],
        description: 'literal "world" = literal "world"',
      }),
    ]);
  });

  test("wordlike", async () => {
    expect(
      await Wordset.union([
        Wordset.literal("test"),
        Wordset.literal("wo rd"),
        Wordset.literal("xqzjvkw"),
      ])
        .wordlike()
        .all(),
    ).toEqual([
      expect.objectContaining({ words: ["TEST"] }),
      expect.objectContaining({ words: ["WO", "RD"] }),
    ]);
  });

  test("matches", async () => {
    const result = await Wordset.literal("things").matches(/^.{4,}$/);
    expect(result.map((d) => d.words.join(""))).toContain("THINGS");
  });

  test("a wordset is single-use", async () => {
    const x = Wordset.literal("ab");
    await expect(x.concat(x).all()).rejects.toThrow(
      "Wordset.run may only be called once",
    );
  });

  test.runIf(runAPITests)("combined operations", async () => {
    const definition = Wordset.synonym("Escort");
    const tadConfused = Wordset.literal("tad").anagram();
    const returningProfit = Wordset.synonym("profit").reverse();
    const wordplay = tadConfused.insert(returningProfit);
    const results = await definition.intersect(wordplay).matches(/^.{6}$/);

    expect(results).toEqual([
      expect.objectContaining({
        words: ["ATTEND"],
      }),
    ]);

    expect(results[0]!.description).toMatchInlineSnapshot(
      `"synonym of "Escort" = AT(TEN<)D*"`,
    );
  });

  test.runIf(runAPITests)("combined operations 2", async () => {
    const wordplay = Wordset.synonym("yard")
      .insert(Wordset.synonym("weak"))
      .reverse();
    const results = await Wordset.synonym("sagging")
      .intersect(wordplay)
      .matches(/^.{6}$/);
    expect(results).toEqual([
      expect.objectContaining({
        words: ["DROOPY"],
      }),
    ]);
  });

  test.runIf(runAPITests)("homophone", async () => {
    const results = await Wordset.literal("whet")
      .homophone()
      .matches(/^.{3}$/);
    expect(results).toContainEqual(
      expect.objectContaining({ words: ["WET"], description: 'WET "WHET"' }),
    );
  });

  test.runIf(runAPITests)("synonym finds short pieces in a range", async () => {
    // ORE is a 3-letter synonym of "material"; a single `sp=?*` query over
    // lengths 1..4 misses it.
    const results = await Wordset.literal("ad")
      .concat(Wordset.synonym("material"))
      .matches(/^.{5}$/);
    expect(results.map((result) => result.joined)).toContain("ADORE");
  });

  test.runIf(runAPITests)("synonym normalizes clue text", async () => {
    expect(
      (await Wordset.synonym("South-East").matches(/^.{2}$/)).map(
        (result) => result.joined,
      ),
    ).toContain("SE");
    expect(
      (await Wordset.synonym("Father’s").matches(/^.{4}$/)).map(
        (result) => result.joined,
      ),
    ).toContain("POPS");
  });

  test.runIf(runAPITests)("synonym inflects to match", async () => {
    const results = await Wordset.synonym("birds").matches(/^.{7}$/);
    expect(results).toContainEqual(
      expect.objectContaining({
        words: ["FALCONS"],
        description: 'synonym of "birds" (FALCON, plural)',
      }),
    );
  });

  test.runIf(runAPITests)("synonym single letters and numerals", async () => {
    // Datamuse suggests E, G, Q, ... for "zero"; only the abbreviations stay.
    expect(
      (await Wordset.synonym("zero").matches(/^.$/))
        .map((result) => result.joined)
        .sort(),
    ).toEqual(["O", "Z"]);
    expect(
      (await Wordset.synonym("1150").matches(/^.{3}$/)).map(
        (result) => result.joined,
      ),
    ).toContain("MCL");
    expect(
      (await Wordset.synonym("post office").matches(/^.{2}$/)).map(
        (result) => result.joined,
      ),
    ).toContain("PO");
  });

  test.runIf(runAPITests)("synonym has no duplicates", async () => {
    const joined = (await Wordset.synonym("about").matches(/^.{1,2}$/)).map(
      (result) => result.joined,
    );
    expect(joined).toEqual([...new Set(joined)]);
  });

  test.runIf(runAPITests)("remove bounds the parent length", async () => {
    const results = await Wordset.synonym("biblical city")
      .remove([0])
      .matches(/^.{5}$/);
    expect(results.map((result) => result.joined)).toContain("ETHEL");
  });

  test("plan", () => {
    // AT(TEN)D: TAD* containing NET<.
    const tree = Wordset.literal("tad")
      .anagram()
      .insert(Wordset.literal("net").reverse())
      .plan(/^a.{4}d$/);
    const [container, content] = tree.children;
    expect(tree.args.pattern.source).toBe("^a.{4}d$");
    expect(container!.args.pattern.length).toEqual(Interval.of(3));
    expect(content!.args.pattern.length).toEqual(Interval.of(3));
    expect(content!.children[0]!.args.pattern.length).toEqual(Interval.of(3));

    // Plans are compile-time, so they can be asked for repeatedly, and
    // don't stop the wordset from running.
    const wordset = Wordset.literal("ten").reverse();
    wordset.plan();
    const reversed = wordset.plan(undefined, new Set(["TEN", "NETS"]));
    expect(reversed.children[0]!.args.candidates).toEqual(
      new Set(["NET", "STEN"]),
    );
  });

  test("plan of an empty pattern is empty", () => {
    const tree = Wordset.literal("ab")
      .concat(Wordset.literal("cd"))
      .plan(Interval.of(5));
    for (const child of tree.children) {
      expect(child.args.pattern.length.isEmpty()).toBe(true);
    }
  });

  test("intersect narrows right to left's results only at run time", async () => {
    const tree = Wordset.literal("net")
      .intersect(Wordset.literal("ten").reverse())
      .plan();
    expect(tree.children[1]!.args.candidates).toBeUndefined();
    expect(
      await Wordset.literal("net")
        .intersect(Wordset.literal("ten").reverse())
        .all(),
    ).toEqual([expect.objectContaining({ words: ["NET"] })]);
  });

  test("intersect checks candidates instead of enumerating", async () => {
    // 14 letters: enumerating the anagrams would take far too long.
    const results = await Wordset.literal("dovetail joints")
      .intersect(Wordset.literal("joints dovetail").anagram())
      .all();
    expect(results).toEqual([
      expect.objectContaining({
        words: ["DOVETAIL", "JOINTS"],
        description: 'literal "dovetail joints" = DOVETAILJOINTS*',
      }),
    ]);
    expect(
      (
        await Wordset.union([
          Wordset.literal("listen"),
          Wordset.literal("lintel"),
          Wordset.literal("silent"),
        ])
          .intersect(Wordset.literal("tinsel").anagram().reverse())
          .all()
      ).map((result) => result.joined),
    ).toEqual(["LISTEN", "SILENT"]);
  });

  test("concat and insert pass candidates to their parts", async () => {
    // 7! × 7! pairs without candidates.
    expect(
      (
        await Wordset.literal("gfedcba nmlkjih")
          .intersect(
            Wordset.literal("abcdefg")
              .anagram()
              .concat(Wordset.literal("hijklmn").anagram()),
          )
          .all()
      ).map((result) => result.joined),
    ).toEqual(["GFEDCBANMLKJIH"]);
    expect(
      (
        await Wordset.literal("gfehijklmndcba")
          .intersect(
            Wordset.literal("abcdefg")
              .anagram()
              .insert(Wordset.literal("hijklmn").anagram()),
          )
          .all()
      ).map((result) => result.joined),
    ).toEqual(["GFEHIJKLMNDCBA"]);
  });

  test("anagram does not enumerate eagerly", async () => {
    // 12! permutations would not fit in a Set; the pattern prunes them.
    const results = await Wordset.literal("reforge chain")
      .anagram()
      .matches(/^change.{6}$/);
    expect(results.map((result) => result.joined)).toContain("CHANGEREFOIR");
  });

  test("values", async () => {
    expect(
      (await Wordset.values(["giant", "big top"]).all()).map((d) => d.words),
    ).toEqual([["GIANT"], ["BIG", "TOP"]]);
    expect(Wordset.values(["a", "abc"]).length).toEqual(Interval.of(1, 3));
  });

  test("any", async () => {
    expect(
      (await Wordset.any(Interval.of(1)).matches(/^[a-c]$/)).map(
        (d) => d.joined,
      ),
    ).toEqual(["A", "B", "C"]);
    expect(await Wordset.any(Interval.of(2)).all()).toHaveLength(26 * 26);
    // With candidates, only checks them.
    expect(
      (
        await Wordset.literal("cat")
          .intersect(Wordset.any(Interval.of(1, 5)))
          .all()
      ).map((d) => d.joined),
    ).toEqual(["CAT"]);
  });

  test("an extra letter", async () => {
    const results = await Wordset.any(Interval.of(1))
      .concat(Wordset.literal("cat"))
      .match(/^.cat$/)
      .all();
    expect(results).toHaveLength(26);
    expect(results[0]).toEqual(
      expect.objectContaining({ words: ["A", "CAT"], description: "A+CAT" }),
    );
  });

  test("match", async () => {
    const tree = Wordset.literal("ten").reverse().match(/^n.t$/).plan(/^.e.$/);
    expect(tree.children[0]!.args.pattern.source).toBe("^NET$");
    expect(
      await Wordset.union([Wordset.literal("net"), Wordset.literal("nut")])
        .match(/^n.t$/)
        .matches(/^.e.$/),
    ).toEqual([expect.objectContaining({ words: ["NET"] })]);
  });

  test("exclude", async () => {
    expect(
      (
        await Wordset.values(["net", "nut", "big top"])
          .exclude(["nut", "bigtop"])
          .all()
      ).map((d) => d.joined),
    ).toEqual(["NET"]);
    expect(
      Wordset.literal("net")
        .exclude(["nut"])
        .plan(undefined, new Set(["NET", "NUT"])).children[0]!.args.candidates,
    ).toEqual(new Set(["NET"]));
  });

  test("source", async () => {
    const net = Wordset.literal("net");
    const reversed = Wordset.literal("ten").reverse();
    const [result] = await net.intersect(reversed).all();
    expect(result!.source).toBeInstanceOf(Wordset);
    const [left, right] = result!.parents;
    expect(left!.source).toBe(net);
    expect(right!.source).toBe(reversed);
    expect(right!.parents[0]!.source).not.toBe(reversed);

    // Pass-through wordsets keep their child's source.
    const literal = Wordset.literal("net");
    const [passed] = await literal.exclude([]).match(/^net$/).all();
    expect(passed!.source).toBe(literal);
  });

  test("wordlist", async () => {
    expect(
      (await Wordset.wordlist().matches(/^tes.$/)).map((d) => d.joined),
    ).toContain("TEST");
    expect(
      (
        await Wordset.values(["word", "xqzv"])
          .intersect(Wordset.wordlist())
          .all()
      ).map((d) => d.joined),
    ).toEqual(["WORD"]);
  });

  test("flatMap", async () => {
    const results = await Wordset.literal("cat")
      .flatMap(([word]) => [`${word}s`, `x${word}`], "pluralish")
      .all();
    expect(results).toEqual([
      expect.objectContaining({
        words: ["CATS"],
        description: "CATS (pluralish of CAT)",
      }),
      expect.objectContaining({ words: ["XCAT"] }),
    ]);
    // Opaque, so nothing is pushed down.
    expect(
      Wordset.literal("cat")
        .flatMap((words) => words)
        .plan(/^.{3}$/).children[0]!.args.pattern.source,
    ).toBe("^.*$");
  });

  test("abort", async () => {
    const aborted = new AbortController();
    aborted.abort(new Error("stop"));
    await expect(
      AsyncIter.toArray(
        Wordset.literal("a").run(undefined, undefined, {
          signal: aborted.signal,
        }),
      ),
    ).rejects.toThrow("stop");

    // 26^6 strings: the timer only fires if the run yields to the event loop.
    const controller = new AbortController();
    setTimeout(() => {
      controller.abort(new Error("stop"));
    }, 20);
    const start = Date.now();
    await expect(
      AsyncIter.toArray(
        Wordset.any(Interval.of(6)).run(undefined, undefined, {
          signal: controller.signal,
        }),
      ),
    ).rejects.toThrow("stop");
    expect(Date.now() - start).toBeLessThan(1000);
  });
});
