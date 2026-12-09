import {
  IndicatorMatcher,
  IndicatorType as Ind,
  indicatorTypes,
} from "../src/indicators.js";
import { lemmatize } from "../src/nlp.js";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { dataDir, parseCSV, parseTSV } from "./util.js";

/**
 * Where an indicator entry came from. When several sources give a phrase the
 * same type, `dedupe` keeps the first in this order.
 */
export const SOURCES = [
  "clueclinic",
  "clueclinic-advanced",
  "rdeits",
  "georgeho",
] as const;
export type Source = (typeof SOURCES)[number];

export type Entry = { lemmas: string[]; type: Ind; source: Source };

/** Beta prior on P(indicator | phrase in clue), as a mean and a strength. */
export type Prior = Record<Source, { mean: number; strength: number }>;

/** Fit to georgeho's labels on held-out puzzles. */
export const DEFAULT_PRIOR: Prior = {
  clueclinic: { mean: 0.15, strength: 5 },
  "clueclinic-advanced": { mean: 0.15, strength: 2 },
  rdeits: { mean: 0.3, strength: 5 },
  georgeho: { mean: 0.01, strength: 2 },
};

export const GEORGEHO_TYPES = [
  "alternation",
  "anagram",
  "container",
  "deletion",
  "hidden",
  "homophone",
  "insertion",
  "reversal",
] as const;
export type GeorgehoType = (typeof GEORGEHO_TYPES)[number];

export const georgehoIndicatorType: Record<GeorgehoType, Ind> = {
  alternation: Ind.Alternation,
  anagram: Ind.Anagram,
  container: Ind.Around,
  deletion: Ind.Deletion,
  hidden: Ind.Hidden,
  homophone: Ind.Homophone,
  insertion: Ind.In,
  reversal: Ind.Reversal,
};

/** The georgeho labels that count as evidence for `type`; empty if none. */
export function georgehoTypesOf(type: Ind): GeorgehoType[] {
  switch (type) {
    case Ind.In:
      return ["insertion"];
    case Ind.Around:
      return ["container"];
    case Ind.Containment:
      return ["insertion", "container"];
    case Ind.Expulsion:
    case Ind.Departure:
      return ["deletion"];
  }
  for (let t: Ind | null = type; t !== null; t = indicatorTypes[t].parent) {
    for (const g of GEORGEHO_TYPES) {
      if (georgehoIndicatorType[g] === t) return [g];
    }
  }
  return [];
}

export const phraseKey = (lemmas: string[]) => lemmas.join(" ");

/** Lemmas of an indicator phrase, without punctuation. */
const phraseLemmas = (phrase: string) =>
  lemmatize(phrase)
    .map((l) => l.lemma)
    .filter(Boolean);

export function clueLemmas(clue: string): string[] {
  return lemmatize(clue.replace(/\s*\([\d,\s-]+\)\s*$/, "")).map(
    (l) => l.lemma,
  );
}

/** Which clues georgeho labels with each phrase, by type. */
export type Labels = Map<string, Map<GeorgehoType, Set<number>>>;

export type Clue = { id: number; puzzle: string; lemmas: string[] };

export async function loadGeorgeho(): Promise<{
  labels: Labels;
  clues: Clue[];
}> {
  const labels: Labels = new Map();
  for await (const { wordplay, indicator, clue_rowids } of parseCSV<{
    wordplay: GeorgehoType;
    indicator: string;
    clue_rowids: string;
  }>("georgeho-indicators.csv")) {
    const key = phraseKey(phraseLemmas(indicator));
    if (!key) continue;
    const byType = labels.get(key) ?? new Map<GeorgehoType, Set<number>>();
    labels.set(key, byType);
    const ids = byType.get(wordplay) ?? new Set<number>();
    byType.set(wordplay, ids);
    for (const [, id] of clue_rowids.matchAll(/\[(\d+)\]/g)) {
      ids.add(Number(id));
    }
  }

  const labelled = new Set<number>();
  for (const byType of labels.values()) {
    for (const ids of byType.values()) {
      for (const id of ids) labelled.add(id);
    }
  }

  const clues: Clue[] = [];
  for await (const { rowid, clue, puzzle_name } of parseCSV<{
    rowid: string;
    clue: string;
    puzzle_name: string;
  }>("georgeho-clues.csv")) {
    const id = Number(rowid);
    if (!labelled.has(id)) continue;
    clues.push({ id, puzzle: puzzle_name, lemmas: clueLemmas(clue) });
  }
  return { labels, clues };
}

/**
 * Keep the strongest source per (phrase, type), and drop a coarse type where
 * the same phrase has one of its finer types.
 */
export function dedupe(entries: Entry[]): Entry[] {
  const best = new Map<string, Entry>();
  for (const entry of entries) {
    if (entry.lemmas.length === 0) continue;
    const key = `${phraseKey(entry.lemmas)}\t${entry.type}`;
    const existing = best.get(key);
    if (
      existing === undefined ||
      SOURCES.indexOf(entry.source) < SOURCES.indexOf(existing.source)
    ) {
      best.set(key, entry);
    }
  }
  const typesOf = new Map<string, Set<Ind>>();
  for (const { lemmas, type } of best.values()) {
    const key = phraseKey(lemmas);
    typesOf.set(key, (typesOf.get(key) ?? new Set()).add(type));
  }
  return [...best.values()].filter(({ lemmas, type }) => {
    const types = typesOf.get(phraseKey(lemmas))!;
    return ![...types].some((t) => isProperDescendant(t, type));
  });
}

function isProperDescendant(t: Ind, ancestor: Ind): boolean {
  for (
    let p = indicatorTypes[t].parent;
    p !== null;
    p = indicatorTypes[p].parent
  ) {
    if (p === ancestor) return true;
  }
  return false;
}

export type Calibrated = { lemmas: string[]; type: Ind; p: number };

/**
 * Labels for the types georgeho doesn't label, by phrase and type: of the
 * labelled clues where the phrase could be that type, how many it is.
 */
export type ManualLabels = Map<string, Map<Ind, { k: number; n: number }>>;

/** See `scripts/data/README.md`. */
export async function loadManualLabels(): Promise<ManualLabels> {
  const res: ManualLabels = new Map();
  for await (const { phrase, candidates, label } of parseTSV<{
    phrase: string;
    candidates: string;
    label: string;
  }>("manual/indicator-labels.tsv")) {
    const key = phraseKey(phraseLemmas(phrase));
    const byType = res.get(key) ?? new Map<Ind, { k: number; n: number }>();
    res.set(key, byType);
    for (const type of candidates.split(",") as Ind[]) {
      const counts = byType.get(type) ?? { k: 0, n: 0 };
      byType.set(type, counts);
      counts.n++;
      if (label === type) counts.k++;
    }
  }
  return res;
}

/**
 * For each entry: `n` labelled clues containing the phrase, and `k` of those
 * where it's labelled with its type. For the types georgeho labels, these
 * count over `clues` (which must all be georgeho-labelled); for the rest, over
 * the manually labelled clues.
 */
export type Evidence = Entry & {
  n: number;
  k: number;
  from: "georgeho" | "manual";
};

export function countEvidence(
  entries: Entry[],
  labels: Labels,
  clues: Clue[],
  manualLabels: ManualLabels,
): Evidence[] {
  const ids = new Set(clues.map((c) => c.id));

  const matcher = new IndicatorMatcher();
  for (const { lemmas, type } of entries) matcher.insert(lemmas, type, 1);

  // labelled phrases per clue, so `n` counts clues whose label we can't
  // locate in the clue text
  const labelledIn = new Map<number, Set<string>>();
  for (const [key, byType] of labels) {
    for (const clueIds of byType.values()) {
      for (const id of clueIds) {
        if (!ids.has(id)) continue;
        labelledIn.set(id, (labelledIn.get(id) ?? new Set()).add(key));
      }
    }
  }

  const n = new Map<string, number>();
  for (const clue of clues) {
    const keys = new Set(labelledIn.get(clue.id));
    for (const { start, end } of matcher.match(clue.lemmas)) {
      keys.add(phraseKey(clue.lemmas.slice(start, end + 1)));
    }
    for (const key of keys) n.set(key, (n.get(key) ?? 0) + 1);
  }

  return entries.map((entry) => {
    const key = phraseKey(entry.lemmas);
    const gTypes = georgehoTypesOf(entry.type);
    if (gTypes.length === 0) {
      const counts = manualLabels.get(key)?.get(entry.type) ?? { k: 0, n: 0 };
      return { ...entry, ...counts, from: "manual" };
    }
    const labelled = new Set<number>();
    for (const g of gTypes) {
      for (const id of labels.get(key)?.get(g) ?? []) {
        if (ids.has(id)) labelled.add(id);
      }
    }
    return {
      ...entry,
      n: n.get(key) ?? 0,
      k: labelled.size,
      from: "georgeho",
    };
  });
}

/**
 * Manually labelled phrases seen at least this often are left out of their type's
 * rate, so "in" and "of" don't set the rate for rarer phrases.
 */
const FREQUENT = 10;
const MANUAL_STRENGTH = 5;

/**
 * Per type, the pooled k / n of its manually labelled entries that aren't
 * frequent, shrunk toward the same over all types.
 */
function manualTypeRates(evidence: Evidence[]): Map<Ind, number> {
  const pooled = new Map<Ind, { k: number; n: number }>();
  let k = 0;
  let n = 0;
  for (const e of evidence) {
    if (e.from !== "manual" || e.n === 0 || e.n >= FREQUENT) continue;
    const counts = pooled.get(e.type) ?? { k: 0, n: 0 };
    pooled.set(e.type, counts);
    counts.k += e.k;
    counts.n += e.n;
    k += e.k;
    n += e.n;
  }
  const overall = k / n;
  const res = new Map<Ind, number>();
  for (const e of evidence) {
    if (e.from !== "manual" || res.has(e.type)) continue;
    const counts = pooled.get(e.type) ?? { k: 0, n: 0 };
    res.set(
      e.type,
      (counts.k + overall * MANUAL_STRENGTH) / (counts.n + MANUAL_STRENGTH),
    );
  }
  return res;
}

/**
 * P(phrase is an indicator of type | phrase appears in a clue): k / n, shrunk
 * toward the entry's source prior, or for manually labelled types, toward the
 * type's rate.
 */
export function calibrate(evidence: Evidence[], prior: Prior): Calibrated[] {
  const typeRates = manualTypeRates(evidence);
  return evidence.map(({ lemmas, type, source, n, k, from }) => {
    const { mean, strength } =
      from === "manual"
        ? { mean: typeRates.get(type)!, strength: MANUAL_STRENGTH }
        : prior[source];
    return { lemmas, type, p: (k + mean * strength) / (n + strength) };
  });
}

type ClueClinicRow = {
  phrase: string;
  standard: string;
  variety?: string;
  effect?: string;
  selection?: string;
  order?: string;
};

/** Every indicator phrase from every source, not yet deduped. */
export async function collectEntries(labels: Labels): Promise<Entry[]> {
  const entries: Entry[] = [];

  // clueclinic
  const addClueClinic = async (
    file: string,
    typeOf: (record: ClueClinicRow) => Ind,
  ) => {
    for await (const record of parseCSV<ClueClinicRow>(
      path.join("clueclinic", file),
    )) {
      entries.push({
        lemmas: phraseLemmas(record.phrase),
        type: typeOf(record),
        source:
          record.standard === "true" ? "clueclinic" : "clueclinic-advanced",
      });
    }
  };

  await addClueClinic("anagram.csv", () => Ind.Anagram);
  await addClueClinic("container.csv", ({ variety }) =>
    variety === "Insertion"
      ? Ind.In
      : variety === "Containment"
        ? Ind.Around
        : Ind.Containment,
  );
  await addClueClinic("deletion.csv", ({ variety = "" }) =>
    variety === "Expulsion"
      ? Ind.Expulsion
      : variety === "Departure"
        ? Ind.Departure
        : variety.includes("last letter")
          ? Ind.Curtail
          : variety.includes("first letter")
            ? Ind.Behead
            : variety.includes("middle") || variety.includes("central")
              ? Ind.Gut
              : variety.includes("both ends")
                ? Ind.Inner
                : Ind.Deletion,
  );
  await addClueClinic("drag-and-drop.csv", () => Ind.Rotation);
  await addClueClinic("hidden.csv", () => Ind.Hidden);
  await addClueClinic("homophone.csv", () => Ind.Homophone);
  await addClueClinic("intermittent.csv", ({ selection = "" }) =>
    selection.includes("odd")
      ? Ind.Odds
      : selection.includes("even")
        ? Ind.Evens
        : Ind.Alternation,
  );
  await addClueClinic("letter-selection.csv", ({ selection = "" }) =>
    selection.startsWith("First letter") // also "First letter (capital)"
      ? Ind.First
      : selection === "Last letter"
        ? Ind.Last
        : selection === "First and last letters"
          ? Ind.Ends
          : selection.startsWith("Middle letter")
            ? Ind.Heart
            : selection === "First or second half"
              ? Ind.Half
              : Ind.Selection,
  );
  await addClueClinic("replacement.csv", () => Ind.Substitution);
  await addClueClinic("reversal.csv", () => Ind.Reversal);
  await addClueClinic("juxtaposition.csv", ({ order }) =>
    order === "Before"
      ? Ind.Before
      : order === "After"
        ? Ind.After
        : Ind.Juxtaposition,
  );
  await addClueClinic("link.csv", () => Ind.Link);

  // georgeho
  for (const [key, byType] of labels) {
    for (const g of byType.keys()) {
      entries.push({
        lemmas: key.split(" "),
        type: georgehoIndicatorType[g],
        source: "georgeho",
      });
    }
  }

  // rdeits
  for (const [file, type] of [
    ["ana_", Ind.Anagram],
    ["ins_", Ind.Containment],
    ["rev_", Ind.Reversal],
  ] as const) {
    const filePath = path.join(dataDir, "rdeits", file);
    const lines = (await fs.readFile(filePath, "utf-8")).split("\n");
    for (const line of lines) {
      const phrase = line.replaceAll("_", " ");
      if (!phrase) continue;
      entries.push({
        lemmas: phraseLemmas(phrase),
        type,
        source: "rdeits",
      });
    }
  }

  return entries;
}
