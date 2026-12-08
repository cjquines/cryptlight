import {
  type CompletionContext,
  type CompletionResult,
} from "@codemirror/autocomplete";
import {
  HighlightStyle,
  LanguageSupport,
  LRLanguage,
  syntaxHighlighting,
  syntaxTree,
} from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import { tags as t } from "@lezer/highlight";
import { dslParser, type OpDef, opDoc, OPS } from "cryptlight";

const dslLanguage = LRLanguage.define({
  name: "cryptlight",
  parser: dslParser,
  languageData: {
    closeBrackets: { brackets: ["(", "[", '"'] },
  },
});

const highlightStyle = HighlightStyle.define([
  { tag: t.function(t.name), color: "#6d28d9" },
  { tag: [t.operator, t.operatorKeyword], color: "#b45309", fontWeight: "600" },
  { tag: t.variableName, color: "#0369a1", fontStyle: "italic" },
  { tag: t.number, color: "#0369a1" },
  { tag: t.special(t.string), color: "#0f766e" },
  { tag: [t.bracket, t.punctuation], color: "#888" },
]);

const option = (op: OpDef, name: string, suffix = "") => ({
  label: name + suffix,
  type: "function",
  detail: op.params,
  info: op.doc,
});

/** `.name` completions: every op. */
const callOptions = OPS.map((op) => option(op, op.name));

/** `name:` completions: ops that take no arguments. */
const prefixOptions = OPS.filter((op) => !op.params).map((op) =>
  option(op, op.name, ":"),
);

/**
 * Where an operand can start, so a prefix op can go. `-` needs a space before
 * it, since `a-b` is a hyphenated word; keywords need one after.
 */
const OPERAND_START = /(^|[(+=|,:*<]|(^|\s)-|\b(in|around|from)\s)\s*$/;

/**
 * Op names after `.`, and `name:` prefix ops where an operand starts. Prefix
 * ops only complete once two letters are typed, since words go there too.
 */
function completeOps(context: CompletionContext): CompletionResult | null {
  const word = context.matchBefore(/\w*/);
  if (!word) {
    return null;
  }
  const line = context.state.doc.lineAt(word.from);
  const before = context.state.sliceDoc(line.from, word.from);
  if (before.endsWith(".")) {
    return { from: word.from, options: callOptions, validFor: /^\w*$/ };
  }
  if (
    OPERAND_START.test(before) &&
    (context.explicit || word.to - word.from >= 2)
  ) {
    return { from: word.from, options: prefixOptions, validFor: /^\w*$/ };
  }
  return null;
}

export function dsl(): LanguageSupport {
  return new LanguageSupport(dslLanguage, [
    syntaxHighlighting(highlightStyle),
    dslLanguage.data.of({ autocomplete: completeOps }),
  ]);
}

/** The doc of the op named or sigil at `pos`, and its span, if any. */
export function opAt(
  state: EditorState,
  pos: number,
  side: -1 | 1,
): { doc: string; from: number; to: number } | null {
  const node = syntaxTree(state).resolveInner(pos, side);
  const doc = opDoc(
    node.name === "OpName" ? state.sliceDoc(node.from, node.to) : node.name,
  );
  return doc ? { doc, from: node.from, to: node.to } : null;
}
