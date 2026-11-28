import { describe, expect, test } from "vitest";
import { analyzeQuery, nodeAt } from "./analyze.js";
import { idSpan } from "./lower.js";

describe("analyzeQuery", () => {
  test("returns the lowered node", () => {
    const analysis = analyzeQuery("escort = _(6)");
    expect(analysis.ok && analysis.node.op).toBe("match");
  });

  test("returns a parse error's span", () => {
    expect(analyzeQuery("a + ")).toMatchObject({ ok: false });
  });
});

describe("idSpan", () => {
  test("parses source ids, not made-up ones", () => {
    expect(idSpan("3-7")).toEqual({ from: 3, to: 7 });
    expect(idSpan("3-7/any")).toBeNull();
  });
});

describe("nodeAt", () => {
  const at = (query: string, pos: number) => {
    const analysis = analyzeQuery(query);
    if (!analysis.ok) throw new Error(analysis.error);
    const node = nodeAt(analysis.node, pos);
    const span = node && idSpan(node.id);
    return span && query.slice(span.from, span.to);
  };

  test("finds the smallest node containing pos", () => {
    expect(at('"tad"* around profit<', 1)).toBe('"tad"');
    expect(at('"tad"* around profit<', 6)).toBe('"tad"*');
    expect(at('"tad"* around profit<', 9)).toBe('"tad"* around profit<');
    expect(at('"tad"* around profit<', 16)).toBe("profit");
  });
});
