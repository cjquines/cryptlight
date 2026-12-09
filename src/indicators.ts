/**
 * Indicator types form a tree. Coarse types are what the coarser sources
 * label; fine types are named for the DSL op or operator they indicate.
 */
export const IndicatorType = {
  Anagram: "anagram",
  Reversal: "reversal",
  Hidden: "hidden",
  Homophone: "homophone",
  Rotation: "rotation",
  Substitution: "substitution",

  /** regular, non-contiguous selection of letters */
  Alternation: "alternation",
  Odds: "odds",
  Evens: "evens",

  /**
   * removal of letters. the line between deletion and selection is
   * subjective: deletion usually takes most of the letters, selection few.
   */
  Deletion: "deletion",
  Behead: "behead",
  Curtail: "curtail",
  Inner: "inner",
  Gut: "gut",
  /** X removing Y */
  Expulsion: "expulsion",
  /** X removed from Y */
  Departure: "departure",

  /** taking a few letters */
  Selection: "selection",
  First: "first",
  Last: "last",
  Ends: "ends",
  Heart: "heart",
  Half: "half",

  /** one word placed inside another */
  Containment: "containment",
  /** X inserted into Y */
  In: "in",
  /** X contains Y */
  Around: "around",

  /** one word placed next to another */
  Juxtaposition: "juxtaposition",
  /** X before Y */
  Before: "before",
  /** X after Y */
  After: "after",

  /** linker between definition and wordplay */
  Link: "link",
} as const;
export type IndicatorType = (typeof IndicatorType)[keyof typeof IndicatorType];

const T = IndicatorType;

export type IndicatorTypeInfo = {
  /** The coarser type this one refines, if any. */
  parent: IndicatorType | null;
  /**
   * How the DSL writes what an indicator of this type indicates, with `x` and
   * `y` for its operands; null for a link, which indicates nothing.
   */
  syntax: string | null;
  /** One-character code for the serialized trie. */
  abbr: string;
  /** Help text for the UI. */
  help?: string;
};

export const indicatorTypes: Record<IndicatorType, IndicatorTypeInfo> = {
  [T.Anagram]: { parent: null, syntax: "x.anagram", abbr: "a" },
  [T.Reversal]: { parent: null, syntax: "x.reverse", abbr: "r" },
  [T.Hidden]: { parent: null, syntax: "x.hidden", abbr: "h" },
  [T.Homophone]: { parent: null, syntax: "x.homophone", abbr: "f" },
  [T.Rotation]: { parent: null, syntax: "x.rotate", abbr: "z" },
  [T.Substitution]: { parent: null, syntax: "x.replace(y, z)", abbr: "s" },

  [T.Alternation]: { parent: null, syntax: "x.odds | x.evens", abbr: "t" },
  [T.Odds]: { parent: T.Alternation, syntax: "x.odds", abbr: "o" },
  [T.Evens]: { parent: T.Alternation, syntax: "x.evens", abbr: "e" },

  [T.Deletion]: { parent: null, syntax: "x - y", abbr: "d" },
  [T.Behead]: { parent: T.Deletion, syntax: "x.behead", abbr: "b" },
  [T.Curtail]: { parent: T.Deletion, syntax: "x.curtail", abbr: "y" },
  [T.Inner]: { parent: T.Deletion, syntax: "x.inner", abbr: "w" },
  [T.Gut]: { parent: T.Deletion, syntax: "x.gut", abbr: "g" },
  [T.Expulsion]: { parent: T.Deletion, syntax: "x - y", abbr: "x" },
  [T.Departure]: { parent: T.Deletion, syntax: "x from y", abbr: "p" },

  [T.Selection]: { parent: null, syntax: "x[…]", abbr: "v" },
  [T.First]: { parent: T.Selection, syntax: "x.first", abbr: "F" },
  [T.Last]: { parent: T.Selection, syntax: "x.last", abbr: "L" },
  [T.Ends]: { parent: T.Selection, syntax: "x.ends", abbr: "n" },
  [T.Heart]: { parent: T.Selection, syntax: "x.heart", abbr: "u" },
  [T.Half]: { parent: T.Selection, syntax: "x.half", abbr: "H" },

  [T.Containment]: { parent: null, syntax: "x in y | x around y", abbr: "c" },
  [T.In]: { parent: T.Containment, syntax: "x in y", abbr: "i" },
  [T.Around]: { parent: T.Containment, syntax: "x around y", abbr: "k" },

  [T.Juxtaposition]: { parent: null, syntax: "x + y | y + x", abbr: "j" },
  [T.Before]: { parent: T.Juxtaposition, syntax: "x + y", abbr: "B" },
  [T.After]: { parent: T.Juxtaposition, syntax: "y + x", abbr: "A" },

  [T.Link]: { parent: null, syntax: null, abbr: "l" },
};

const abbrIndicator = new Map(
  Object.entries(indicatorTypes).map(([type, { abbr }]) => [
    abbr,
    type as IndicatorType,
  ]),
);

export type IndicatorMatch = {
  start: number;
  end: number;
  type: IndicatorType;
  /**
   * How likely this phrase is acting as an indicator of `type`: an integer
   * from 1 to 100, comparable across matches.
   */
  score: number;
};

const DIGIT = /[0-9]/;

class IndicatorNode {
  lemma: string;
  children: Map<string, IndicatorNode>;
  scores: Map<IndicatorType, number>;

  constructor(lemma: string) {
    this.lemma = lemma;
    this.children = new Map();
    this.scores = new Map();
  }

  *dump(): Generator<string> {
    yield [this.lemma, this.dumpScores(), this.children.size > 0 ? ">" : ""]
      .filter(Boolean)
      .join(" ");
    for (const child of this.children.values()) {
      yield* child.dump();
    }
    if (this.children.size > 0) {
      yield "<";
    }
  }

  dumpScores(): string {
    return Array.from(this.scores)
      .sort((a, b) => b[1] - a[1])
      .flatMap(([type, score]) => [indicatorTypes[type].abbr, score])
      .join("");
  }

  parseScores(scores?: string) {
    if (!scores) {
      return;
    }
    let i = 0;
    while (i < scores.length) {
      const type = abbrIndicator.get(scores[i]!);
      if (!type) {
        throw new Error(`unknown abbr: ${scores[i]!}`);
      }
      const startDigit = ++i;
      while (i < scores.length && DIGIT.test(scores[i]!)) {
        i++;
      }
      const score = parseInt(scores.slice(startDigit, i), 10);
      this.scores.set(type, score);
    }
  }

  insert(lemmas: string[], type: IndicatorType, score: number) {
    if (lemmas.length === 0) {
      this.scores.set(type, Math.max(this.scores.get(type) ?? 0, score));
      return;
    }
    const [first, ...rest] = lemmas as [string, ...string[]];
    const child = this.children.get(first);
    if (child === undefined) {
      this.children.set(first, new IndicatorNode(first));
    }
    this.children.get(first)!.insert(rest, type, score);
  }

  *follow(
    lemmas: string[],
    start: number,
    end: number,
  ): Generator<IndicatorMatch> {
    for (const [type, score] of this.scores) {
      yield { start, end, type, score };
    }
    const child = lemmas[end + 1]
      ? this.children.get(lemmas[end + 1]!)
      : undefined;
    if (child === undefined) {
      return;
    }
    yield* child.follow(lemmas, start, end + 1);
  }
}

export class IndicatorMatcher {
  children: Map<string, IndicatorNode>;

  constructor() {
    this.children = new Map();
  }

  dump(): string[] {
    const lines = [];
    for (const child of this.children.values()) {
      lines.push(...child.dump());
    }
    return lines;
  }

  parse(lines: string[]) {
    const stack: (this | IndicatorNode)[] = [this];
    for (const line of lines) {
      if (line === "<") {
        stack.pop();
        continue;
      }
      const [lemma, ...parts] = line.split(" ");
      const hasChildren = parts.at(-1) === ">" ? !!parts.pop() : false;
      const node = new IndicatorNode(lemma!);
      node.parseScores(parts[0]);
      stack.at(-1)!.children.set(lemma!, node);
      if (hasChildren) {
        stack.push(node);
      }
    }
  }

  /** `score` is as in `IndicatorMatch`. */
  insert(lemmas: string[], type: IndicatorType, score: number) {
    if (!Number.isInteger(score) || score < 1 || score > 100) {
      throw new Error(`score not an integer from 1 to 100: ${String(score)}`);
    }
    lemmas = lemmas.filter(Boolean);
    // the serialized trie is space-separated
    const spaced = lemmas.find((lemma) => /\s/.test(lemma));
    if (spaced !== undefined) {
      throw new Error(`lemma has whitespace: ${JSON.stringify(spaced)}`);
    }
    if (lemmas.length === 0) {
      return;
    }
    const [first, ...rest] = lemmas as [string, ...string[]];
    const child = this.children.get(first);
    if (child === undefined) {
      this.children.set(first, new IndicatorNode(first));
    }
    this.children.get(first)!.insert(rest, type, score);
  }

  *match(lemmas: string[]): Generator<IndicatorMatch> {
    for (let start = 0; start < lemmas.length; start++) {
      const child = this.children.get(lemmas[start]!);
      if (!child) {
        continue;
      }
      for (const result of child.follow(lemmas, start, start)) {
        yield result;
      }
    }
  }
}
