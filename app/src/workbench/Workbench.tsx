import {
  type DerivationData,
  idSpan,
  type IndicatorMatch,
  type NodeId,
  nodeValues,
  type PlanData,
  walk,
} from "cryptlight";
import { useState } from "react";
import { useStore } from "../store.ts";
import { clueParts } from "./clues.ts";
import { ClueText } from "./ClueText.tsx";
import { type ActiveQuery, QueryEditor } from "./QueryEditor.tsx";
import type { Clue, ClueView, Run } from "./slice.ts";
import "./Workbench.css";

function findPlan(plan: PlanData, id: NodeId): PlanData | null {
  if (plan.node === id) return plan;
  for (const child of plan.children) {
    const found = findPlan(child, id);
    if (found) return found;
  }
  return null;
}

function formatLength(length: PlanData["length"]): string {
  if (length === null) return "∅";
  const [min, max] = length;
  if (max === null) return `${String(min)}+`;
  return min === max ? String(min) : `${String(min)}–${String(max)}`;
}

function ClueLine({
  clue,
  indicators,
}: {
  clue: Clue;
  indicators: IndicatorMatch[];
}) {
  const { number, tokens, enumeration } = clueParts(clue.text);
  return (
    <div className="wb-clue">
      {number && <span className="wb-clue-number">{number} </span>}
      <ClueText tokens={tokens} indicators={indicators} />
      {enumeration && <span className="wb-clue-enum"> {enumeration}</span>}
    </div>
  );
}

/** Ops whose value is just their parts' values, so not worth showing. */
const UNANNOTATED = new Set([
  "literal",
  "concat",
  "intersect",
  "match",
  "union",
]);

/** The value each subtree of the run's query took in `item`. */
function Values({ run, item }: { run: Run; item: DerivationData | undefined }) {
  const values = item ? nodeValues(item) : null;
  const shown = values
    ? Array.from(walk(run.root)).flatMap((node) => {
        const span = idSpan(node.id);
        const value = values.get(node.id);
        if (
          !span ||
          value === undefined ||
          node === run.root ||
          UNANNOTATED.has(node.op)
        ) {
          return [];
        }
        return [{ span, value, source: run.query.slice(span.from, span.to) }];
      })
    : [];
  shown.sort((a, b) => a.span.from - b.span.from || b.span.to - a.span.to);

  return (
    <div className="wb-values">
      {shown.map(({ span, value, source }) => (
        <span key={`${String(span.from)}-${String(span.to)}`}>
          <span className="wb-value-source">{source}</span>{" "}
          <span className="wb-value">{value.toLowerCase()}</span>
        </span>
      ))}
    </div>
  );
}

function Status({
  run,
  active,
}: {
  run: Run | null;
  active: ActiveQuery | null;
}) {
  const analysis = active?.analysis;
  if (analysis && !analysis.ok) {
    return <div className="wb-status error">{analysis.error}</div>;
  }
  const current = run !== null && active !== null && run.query === active.text;
  const cursorPlan =
    // The root's plan is what's pushed into it, which is nothing.
    current &&
    run.plan &&
    active.cursorNode &&
    active.cursorNode !== run.root.id
      ? findPlan(run.plan, active.cursorNode)
      : null;
  const targetSpan = current && run.target !== null ? idSpan(run.target) : null;
  const target = targetSpan
    ? active!.text.slice(targetSpan.from, targetSpan.to)
    : null;

  return (
    <div className="wb-status">
      {target !== null && <span className="wb-target">{target}</span>}
      {run && (
        <span>
          {run.status === "error"
            ? run.error
            : `${String(run.items.length)}${run.status === "paused" ? "+" : ""}${run.status === "running" ? "…" : ""}`}
        </span>
      )}
      {cursorPlan && (
        <span className="wb-plan" title={cursorPlan.pattern}>
          len {formatLength(cursorPlan.length)}
          {cursorPlan.candidates !== null &&
            ` · ${String(cursorPlan.candidates)} cand`}
        </span>
      )}
    </div>
  );
}

function Results({
  clueId,
  view,
  stale,
}: {
  clueId: string;
  view: ClueView;
  /** Whether the results aren't for the line the cursor is on. */
  stale: boolean;
}) {
  const hoverResult = useStore((state) => state.hoverResult);
  const focusResult = useStore((state) => state.focusResult);
  const moreResults = useStore((state) => state.moreResults);
  const { run, focused } = view;
  if (!run || run.items.length === 0) {
    return null;
  }

  return (
    <div
      className={`wb-results ${stale ? "stale" : ""}`}
      onMouseLeave={() => {
        hoverResult(clueId, null);
      }}
    >
      {run.items.map((item, i) => (
        <button
          key={i}
          className={`wb-result ${focused === i ? "focused" : ""}`}
          title={item.description}
          onMouseEnter={() => {
            hoverResult(clueId, i);
          }}
          onClick={() => {
            focusResult(clueId, focused === i ? null : i);
          }}
        >
          {item.words.join(" ")}
        </button>
      ))}
      {run.status === "paused" && (
        <button
          className="wb-result more"
          onClick={() => {
            moreResults(clueId);
          }}
        >
          more
        </button>
      )}
    </div>
  );
}

function ClueSection({ clue }: { clue: Clue }) {
  const view = useStore((state) => state.views[clue.id]);
  const setQueries = useStore((state) => state.setQueries);
  const runQuery = useStore((state) => state.runQuery);
  const [active, setActive] = useState<ActiveQuery | null>(null);

  const run = view?.run ?? null;
  const shown = view?.hovered ?? view?.focused ?? null;
  const item = shown === null ? undefined : run?.items[shown];
  const current = run !== null && run.query === active?.text;

  return (
    <section className="wb-section">
      <ClueLine clue={clue} indicators={view?.indicators ?? []} />
      <QueryEditor
        doc={clue.queries}
        onChange={(doc) => {
          setQueries(clue.id, doc);
        }}
        onActive={(query) => {
          setActive(query);
          if (query.analysis?.ok) {
            runQuery(clue.id, query.text, null);
          }
        }}
        onEvaluate={(query, target) => {
          if (query.analysis?.ok) {
            runQuery(clue.id, query.text, target, true);
          }
        }}
      />
      <div className="wb-values-row">
        {current && <Values run={run} item={item} />}
      </div>
      <Status run={run} active={active} />
      {view && <Results clueId={clue.id} view={view} stale={!current} />}
    </section>
  );
}

export function Workbench() {
  const cluesInput = useStore((state) => state.cluesInput);
  const setCluesInput = useStore((state) => state.setCluesInput);
  const loadClues = useStore((state) => state.loadClues);
  const clues = useStore((state) => state.clues);

  return (
    <div className="workbench">
      <div className="wb-input">
        <textarea
          value={cluesInput}
          onChange={(e) => {
            setCluesInput(e.target.value);
          }}
        />
        <button onClick={loadClues}>light</button>
      </div>
      {clues.map((clue) => (
        <ClueSection key={clue.id} clue={clue} />
      ))}
    </div>
  );
}
