import { lemmatize } from "cryptlight";

const ENUMERATION = /\s*\(([^()]*)\)\s*$/;
const NUMBER = /^\s*\d+[a-z]?[.:]\s*/i;

export type ClueParts = {
  /** A leading clue number like "14.", if any. */
  number: string;
  /** The clue's words, with surrounding punctuation and space. */
  tokens: { text: string; lemma: string }[];
  /** A trailing enumeration like "(7)", if any. */
  enumeration: string;
};

/** Split pasted text into clues, one per non-empty line. */
export function splitClues(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

export function clueParts(clue: string): ClueParts {
  const number = NUMBER.exec(clue)?.[0] ?? "";
  const rest = clue.slice(number.length);
  const enumeration = ENUMERATION.exec(rest)?.[0] ?? "";
  const body = rest.slice(0, rest.length - enumeration.length);
  return {
    number: number.trim(),
    tokens: lemmatize(body),
    enumeration: enumeration.trim(),
  };
}
