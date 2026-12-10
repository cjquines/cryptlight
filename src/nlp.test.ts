import { describe, expect, test } from "vitest";
import { inflect, lemmatize, uninflect } from "./nlp.js";

describe("nlp", () => {
  test("uninflect", () => {
    expect(uninflect("birds")).toEqual({ inflection: "plural", base: "bird" });
    expect(uninflect("Gut parasites")).toEqual({
      inflection: "plural",
      base: "gut parasite",
    });
    expect(uninflect("threatened")).toEqual({
      inflection: "past",
      base: "threaten",
    });
    expect(uninflect("running")).toEqual({ inflection: "gerund", base: "run" });
    expect(uninflect("bigger")).toEqual({
      inflection: "comparative",
      base: "big",
    });
    expect(uninflect("sleepiest")).toEqual({
      inflection: "superlative",
      base: "sleepy",
    });
    expect(uninflect("Escort")).toBeNull();
    expect(uninflect("red")).toBeNull();
  });

  test("inflect", () => {
    expect(inflect("falcon", "plural")).toEqual(["falcons"]);
    expect(inflect("child", "plural")).toEqual(["children"]);
    expect(inflect("threaten", "plural")).toEqual(["threatens"]);
    expect(inflect("oil slick", "plural")).toEqual(["oil slicks"]);
    expect(inflect("threaten", "past")).toEqual(["threatened"]);
    expect(inflect("run", "gerund")).toEqual(["running"]);
    expect(inflect("sleepy", "superlative")).toEqual(["sleepiest"]);
  });
});

describe("lemmatize", () => {
  test("keeps every sentence", () => {
    expect(
      lemmatize("Paddled? Put into horizontal lines").map((t) => t.text),
    ).toEqual(["Paddled? ", "Put ", "into ", "horizontal ", "lines"]);
  });

  test("lemmatizes a word the same in context", () => {
    expect(lemmatize("Pig eating young fish").map((t) => t.lemma)).toEqual([
      "pig",
      "eat",
      "young",
      "fish",
    ]);
  });

  test("keeps one lemma per word", () => {
    expect(lemmatize("It isn't here").map((t) => t.lemma)).not.toContainEqual(
      expect.stringMatching(/\s/),
    );
  });
});
