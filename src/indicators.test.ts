import * as fs from "node:fs/promises";
import * as url from "node:url";
import { describe, expect, test } from "vitest";
import { OPS } from "./dsl/ops.js";
import {
  IndicatorMatcher,
  type IndicatorType,
  indicatorTypes,
} from "./indicators.js";

describe("Indicators", () => {
  const indicators = new IndicatorMatcher();

  test("parse and match", async () => {
    const start = Date.now();
    const data = await fs.readFile(
      url.fileURLToPath(new URL("./data/indicators.txt", import.meta.url)),
      "utf-8",
    );
    indicators.parse(data.split("\n"));
    expect(Date.now() - start).toBeLessThan(1000);

    const matches = new Set(
      Array.from(indicators.match(["break", "down"]), ({ start, end, type }) =>
        [start, end, type].join("-"),
      ),
    );

    expect(matches.has("0-0-anagram")).toBe(true);
    expect(matches.has("0-1-anagram")).toBe(true);
    expect(matches.has("1-1-reversal")).toBe(true);
  });
});

describe("indicatorTypes", () => {
  const infos = Object.values(indicatorTypes);

  test("syntax names only DSL ops", () => {
    const ops = new Set(OPS.map((op) => op.name));
    for (const { syntax } of infos) {
      for (const [, name] of (syntax ?? "").matchAll(/\.(\w+)/g)) {
        expect(ops).toContain(name);
      }
    }
  });

  test("abbrs are distinct", () => {
    const abbrs = infos.map(({ abbr }) => abbr);
    expect(new Set(abbrs).size).toBe(abbrs.length);
  });

  test("abbrs are one non-digit character", () => {
    // the serialized trie writes an abbr followed by its score's digits
    for (const { abbr } of infos) {
      expect(abbr).toMatch(/^[^\d\s<>]$/u);
    }
  });

  test("parents form a tree", () => {
    for (const type of Object.keys(indicatorTypes) as IndicatorType[]) {
      const seen = new Set<IndicatorType>();
      for (let t: IndicatorType | null = type; t !== null;) {
        expect(seen).not.toContain(t);
        seen.add(t);
        t = indicatorTypes[t].parent;
      }
    }
  });

  test("every type survives a dump and parse", () => {
    const matcher = new IndicatorMatcher();
    const types = Object.keys(indicatorTypes) as IndicatorType[];
    types.forEach((type, i) => {
      matcher.insert(["word"], type, i + 1);
    });
    const parsed = new IndicatorMatcher();
    parsed.parse(matcher.dump());
    expect(
      new Map([...parsed.match(["word"])].map((m) => [m.type, m.score])),
    ).toEqual(new Map(types.map((type, i) => [type, i + 1])));
  });
});
