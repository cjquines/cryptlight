import { styleTags, tags as t } from "@lezer/highlight";

export const dslHighlighting = styleTags({
  OpName: t.function(t.name),
  '"*" "<" "?" "!" "+" "-" "|" "=" "/" "//"': t.operator,
  "in around from": t.operatorKeyword,
  IndexName: t.variableName,
  Number: t.number,
  Pattern: t.special(t.string),
  '"(" ")" "[" "]" "[[" "]]"': t.bracket,
  '"." "," ":"': t.punctuation,
});
