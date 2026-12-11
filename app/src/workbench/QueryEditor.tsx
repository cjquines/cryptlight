import {
  acceptCompletion,
  autocompletion,
  closeBrackets,
  completionStatus,
  moveCompletionSelection,
  selectedCompletion,
} from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { type Diagnostic, linter } from "@codemirror/lint";
import {
  type EditorState,
  type Extension,
  RangeSetBuilder,
  StateField,
} from "@codemirror/state";
import {
  type Command,
  Decoration,
  type DecorationSet,
  EditorView,
  hoverTooltip,
  keymap,
} from "@codemirror/view";
import {
  analyzeQuery,
  idSpan,
  nodeAt,
  type NodeId,
  type QueryAnalysis,
  walk,
  type Warning,
} from "cryptlight";
import { useEffect, useRef } from "react";
import { dsl, opAt } from "./language.ts";

// TODO(CJ): write these messages.
const WARNING_MESSAGES: Record<Warning["code"], string> = {
  "bare-in-literal-position": "bare-in-literal-position",
  "literal-in-synonym-position": "literal-in-synonym-position",
  "literal-at-top": "literal-at-top",
};

/** The query line the cursor is on. */
export type ActiveQuery = {
  text: string;
  analysis: QueryAnalysis | null;
  /** The subtree under the cursor, if the line parses. */
  cursorNode: NodeId | null;
};

const analyses = new Map<string, QueryAnalysis>();

/** `analyzeQuery`, cached: every line is analyzed on every change. */
function cachedAnalyze(text: string): QueryAnalysis {
  let analysis = analyses.get(text);
  if (!analysis) {
    if (analyses.size > 500) analyses.clear();
    analysis = analyzeQuery(text);
    analyses.set(text, analysis);
  }
  return analysis;
}

function activeQuery(state: EditorState): ActiveQuery {
  const head = state.selection.main.head;
  const line = state.doc.lineAt(head);
  const text = line.text;
  if (text.trim() === "") {
    return { text, analysis: null, cursorNode: null };
  }
  const analysis = cachedAnalyze(text);
  const cursorNode = analysis.ok
    ? (nodeAt(analysis.node, head - line.from)?.id ?? null)
    : null;
  return { text, analysis, cursorNode };
}

const literalMark = Decoration.mark({ class: "cm-dsl-literal" });
const synonymMark = Decoration.mark({ class: "cm-dsl-synonym" });
const cursorMark = Decoration.mark({ class: "cm-dsl-cursor-node" });

/** Literal/synonym colors on every line; the subtree under the cursor. */
function decorations(state: EditorState): DecorationSet {
  const head = state.selection.main.head;
  const ranges: { from: number; to: number; deco: Decoration }[] = [];

  for (let n = 1; n <= state.doc.lines; n++) {
    const line = state.doc.line(n);
    if (line.text.trim() === "") continue;
    const analysis = cachedAnalyze(line.text);
    if (!analysis.ok) continue;
    const at = (pos: number) => line.from + pos;

    if (head >= line.from && head <= line.to) {
      const node = nodeAt(analysis.node, head - line.from);
      const span = node && idSpan(node.id);
      if (span && node !== analysis.node) {
        ranges.push({ from: at(span.from), to: at(span.to), deco: cursorMark });
      }
    }

    for (const node of walk(analysis.node)) {
      const span = idSpan(node.id);
      if (!span || (node.op !== "literal" && node.op !== "synonym")) continue;
      ranges.push({
        from: at(span.from),
        to: at(span.to),
        deco: node.op === "literal" ? literalMark : synonymMark,
      });
    }
  }

  ranges.sort(
    (a, b) =>
      a.from - b.from || a.deco.startSide - b.deco.startSide || a.to - b.to,
  );
  const builder = new RangeSetBuilder<Decoration>();
  for (const { from, to, deco } of ranges) {
    builder.add(from, to, deco);
  }
  return builder.finish();
}

const decorationField = StateField.define<DecorationSet>({
  create: decorations,
  update: (value, tr) =>
    tr.docChanged || tr.selection ? decorations(tr.state) : value,
  provide: (field) => EditorView.decorations.from(field),
});

const lint = linter(
  (view) => {
    const diagnostics: Diagnostic[] = [];
    const { doc } = view.state;
    for (let n = 1; n <= doc.lines; n++) {
      const line = doc.line(n);
      if (line.text.trim() === "") continue;
      const analysis = cachedAnalyze(line.text);
      if (analysis.ok) {
        for (const { span, code } of analysis.warnings) {
          diagnostics.push({
            from: line.from + span.from,
            to: line.from + span.to,
            severity: "warning",
            message: WARNING_MESSAGES[code],
          });
        }
        continue;
      }
      diagnostics.push({
        from: line.from + analysis.span.from,
        to: line.from + analysis.span.to,
        severity: "error",
        message: analysis.error,
      });
    }
    return diagnostics;
  },
  { delay: 0 },
);

/** An op's doc on its name or sigil; whether a word is literal or synonym. */
const hover = hoverTooltip((view, pos, side) => {
  const op = opAt(view.state, pos, side);
  let text: string | null = null;
  let from = pos;
  let to = pos;
  if (op) {
    text = op.doc;
    ({ from, to } = op);
  } else {
    const line = view.state.doc.lineAt(pos);
    const analysis = cachedAnalyze(line.text);
    const node = analysis.ok ? nodeAt(analysis.node, pos - line.from) : null;
    const span = node && idSpan(node.id);
    if (span && (node.op === "literal" || node.op === "synonym")) {
      text = node.op === "literal" ? "literal" : "synonym";
      from = line.from + span.from;
      to = line.from + span.to;
    }
  }
  if (text === null) {
    return null;
  }
  const content = text;
  return {
    pos: from,
    end: to,
    above: true,
    create: () => {
      const dom = document.createElement("div");
      dom.className = "cm-dsl-hover";
      dom.textContent = content;
      return { dom };
    },
  };
});

/** Accept the selected completion, or the first if none is selected. */
const tabComplete: Command = (view) => {
  if (completionStatus(view.state) !== "active") {
    return false;
  }
  if (!selectedCompletion(view.state)) {
    moveCompletionSelection(true)(view);
  }
  return acceptCompletion(view);
};

const theme = EditorView.theme({
  "&": { fontSize: "0.9em" },
  "&.cm-focused": { outline: "none" },
  ".cm-content": { fontFamily: "'IBM Plex Mono', monospace", padding: "0" },
  ".cm-line": { padding: "0" },
  ".cm-scroller": { overflow: "visible" },
});

export type QueryEditorProps = {
  doc: string;
  onChange: (doc: string) => void;
  /** The cursor moved, or the doc changed. */
  onActive: (query: ActiveQuery) => void;
  /** Run `target` of the active line, or the whole line if null. */
  onEvaluate: (query: ActiveQuery, target: NodeId | null) => void;
};

export function QueryEditor(props: QueryEditorProps) {
  const parent = useRef<HTMLDivElement>(null);
  const callbacks = useRef(props);
  useEffect(() => {
    callbacks.current = props;
  });

  useEffect(() => {
    const extensions: Extension[] = [
      history(),
      closeBrackets(),
      // Words go where prefix ops complete, so Enter shouldn't accept one
      // that was never picked: Tab or arrows pick.
      autocompletion({ icons: false, selectOnOpen: false }),
      keymap.of([
        { key: "Tab", run: tabComplete },
        {
          key: "Mod-Enter",
          run: (v) => {
            const query = activeQuery(v.state);
            callbacks.current.onEvaluate(query, query.cursorNode);
            return true;
          },
        },
        {
          key: "Mod-Shift-Enter",
          run: (v) => {
            callbacks.current.onEvaluate(activeQuery(v.state), null);
            return true;
          },
        },
        ...defaultKeymap,
        ...historyKeymap,
      ]),
      dsl(),
      decorationField,
      lint,
      hover,
      EditorView.lineWrapping,
      theme,
      EditorView.updateListener.of((update) => {
        if (update.docChanged) {
          callbacks.current.onChange(update.state.doc.toString());
        }
        if (update.docChanged || update.selectionSet || update.focusChanged) {
          callbacks.current.onActive(activeQuery(update.state));
        }
      }),
    ];
    const v = new EditorView({
      doc: callbacks.current.doc,
      extensions,
      parent: parent.current!,
    });
    callbacks.current.onActive(activeQuery(v.state));
    return () => {
      v.destroy();
    };
  }, []);

  return <div className="wb-editor" ref={parent} />;
}
