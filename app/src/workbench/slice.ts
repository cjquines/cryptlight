import {
  analyzeQuery,
  type DerivationData,
  type IndicatorMatch,
  type Node,
  type NodeId,
  type PlanData,
} from "cryptlight";
import type { StateCreator } from "zustand";
import type { State } from "../store.ts";
import type { WorkerInput, WorkerOutput } from "../worker.ts";
import { clueParts, splitClues } from "./clues.ts";

/** Results per page. */
const PAGE = 50;
/** How long to wait after an edit before running, in milliseconds. */
const RUN_DEBOUNCE_MS = 300;

/** The clues and queries the workbench starts with. */
const EXAMPLE: { text: string; queries: string }[] = [
  {
    text: "1. Escort is tad confused about returning profit (6)",
    queries: 'escort = "tad"* around <profit = _(6)',
  },
  {
    text: "5. Victor turned over after half-deterred saint slipped up and can't stand (7)",
    queries: 'half:"deterred" + _? + saint< = _(7)',
  },
];

export type Clue = {
  id: string;
  text: string;
  /** The query editor's document: one query per line. */
  queries: string;
};

export type Run = {
  requestID: number;
  /** The query line that was run. */
  query: string;
  root: Node;
  /** The subtree run, or null for the whole query. */
  target: NodeId | null;
  plan: PlanData | null;
  items: DerivationData[];
  status: "running" | "paused" | "done" | "error";
  error?: string;
};

export type ClueView = {
  run: Run | null;
  /** Result whose values the editor shows: hovered, else focused. */
  hovered: number | null;
  focused: number | null;
  indicators: IndicatorMatch[];
};

export type WorkbenchState = {
  /** The clue list as pasted. */
  cluesInput: string;
  clues: Clue[];
  views: Partial<Record<string, ClueView>>;
  nextRequestID: number;

  setCluesInput: (value: string) => void;
  /** Split the input into clues, keeping queries of unchanged clues. */
  loadClues: () => void;
  setQueries: (clueId: string, queries: string) => void;
  /**
   * Run query `line` of the clue, or just its subtree `target`. Debounced
   * unless `now`; does nothing if that's already what last ran.
   */
  runQuery: (
    clueId: string,
    line: string,
    target: NodeId | null,
    now?: boolean,
  ) => void;
  moreResults: (clueId: string) => void;
  hoverResult: (clueId: string, index: number | null) => void;
  focusResult: (clueId: string, index: number | null) => void;
  requestIndicators: () => void;
  rerunAll: () => void;
  handleWorkbenchOutput: (
    data: Extract<
      WorkerOutput,
      { type: `wordset:${string}` } | { type: "indicators:clue" }
    >,
  ) => void;
};

const emptyView: ClueView = {
  run: null,
  hovered: null,
  focused: null,
  indicators: [],
};

export function createWorkbenchSlice(
  send: (input: WorkerInput) => void,
): StateCreator<State, [], [], WorkbenchState> {
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Which clue each request is for. */
  const requestClue = new Map<number, string>();
  /** The last line each clue asked to run, for rerunning. */
  const lastAsked = new Map<string, string>();

  return (set, get) => {
    const updateView = (clueId: string, patch: Partial<ClueView>) => {
      set((state) => ({
        views: {
          ...state.views,
          [clueId]: { ...(state.views[clueId] ?? emptyView), ...patch },
        },
      }));
    };

    const updateRun = (
      requestID: number,
      patch: (run: Run) => Partial<Run>,
    ) => {
      const clueId = requestClue.get(requestID);
      const run = clueId && get().views[clueId]?.run;
      if (!clueId || !run || run.requestID !== requestID) {
        return;
      }
      updateView(clueId, { run: { ...run, ...patch(run) } });
    };

    const startRun = (clueId: string, line: string, target: NodeId | null) => {
      const analysis = analyzeQuery(line);
      if (!analysis.ok) {
        return;
      }
      const old = get().views[clueId]?.run;
      if (old) {
        send({ type: "wordset:abort", requestID: old.requestID });
        requestClue.delete(old.requestID);
      }
      const requestID = get().nextRequestID;
      set({ nextRequestID: requestID + 1 });
      requestClue.set(requestID, clueId);
      updateView(clueId, {
        run: {
          requestID,
          query: line,
          root: analysis.node,
          target,
          plan: null,
          items: [],
          status: "running",
        },
        hovered: null,
        focused: null,
      });
      if (!get().wordsetReady) {
        return;
      }
      send({ type: "wordset:plan", requestID, root: analysis.node });
      send({
        type: "wordset:run",
        requestID,
        root: analysis.node,
        ...(target === null ? {} : { target }),
        limit: PAGE,
      });
    };

    return {
      cluesInput: EXAMPLE.map((clue) => clue.text).join("\n"),
      clues: EXAMPLE.map((clue) => ({ id: crypto.randomUUID(), ...clue })),
      views: {},
      nextRequestID: 0,

      setCluesInput: (value) => {
        set({ cluesInput: value });
      },
      loadClues: () => {
        const old = new Map(get().clues.map((clue) => [clue.text, clue]));
        const clues = [...new Set(splitClues(get().cluesInput))].map(
          (text) =>
            old.get(text) ?? {
              id: crypto.randomUUID(),
              text,
              queries: "",
            },
        );
        set({ clues });
        get().requestIndicators();
      },
      setQueries: (clueId, queries) => {
        set((state) => ({
          clues: state.clues.map((clue) =>
            clue.id === clueId ? { ...clue, queries } : clue,
          ),
        }));
      },
      runQuery: (clueId, line, target, now = false) => {
        lastAsked.set(clueId, line);
        clearTimeout(timers.get(clueId));
        const run = get().views[clueId]?.run;
        // An edit or cursor move (not `now`) keeps whatever subtree of the
        // same line was last evaluated.
        if (run?.query === line && (run.target === target || !now)) {
          return;
        }
        if (now) {
          startRun(clueId, line, target);
        } else {
          timers.set(
            clueId,
            setTimeout(() => {
              startRun(clueId, line, target);
            }, RUN_DEBOUNCE_MS),
          );
        }
      },
      moreResults: (clueId) => {
        const run = get().views[clueId]?.run;
        if (run?.status === "paused") {
          updateView(clueId, { run: { ...run, status: "running" } });
          send({ type: "wordset:more", requestID: run.requestID, limit: PAGE });
        }
      },
      hoverResult: (clueId, index) => {
        updateView(clueId, { hovered: index });
      },
      focusResult: (clueId, index) => {
        updateView(clueId, { focused: index });
      },
      requestIndicators: () => {
        if (!get().workerReady) {
          return;
        }
        for (const clue of get().clues) {
          const lemmas = clueParts(clue.text).tokens.map((t) => t.lemma);
          const requestID = get().nextRequestID;
          set({ nextRequestID: requestID + 1 });
          requestClue.set(requestID, clue.id);
          send({ type: "indicators:clue", requestID, lemmas });
        }
      },
      rerunAll: () => {
        for (const [clueId, line] of lastAsked) {
          const run = get().views[clueId]?.run;
          startRun(clueId, line, run?.query === line ? run.target : null);
        }
      },
      handleWorkbenchOutput: (data) => {
        switch (data.type) {
          case "indicators:clue": {
            const clueId = requestClue.get(data.requestID);
            requestClue.delete(data.requestID);
            if (clueId) {
              updateView(clueId, { indicators: data.matches });
            }
            return;
          }
          case "wordset:plan":
            updateRun(data.requestID, () => ({ plan: data.plan }));
            return;
          case "wordset:results":
            updateRun(data.requestID, (run) => ({
              items: [...run.items, ...data.results],
              status: data.status,
            }));
            return;
          case "wordset:error":
            updateRun(data.requestID, () => ({
              status: "error",
              error: data.error,
            }));
            return;
          default:
            data satisfies never;
        }
      },
    };
  };
}
