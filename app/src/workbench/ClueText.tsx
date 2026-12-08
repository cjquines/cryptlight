import * as Floating from "@floating-ui/react";
import type { IndicatorMatch } from "cryptlight";
import { useState } from "react";

/** Indicator matches for the phrase starting at some token, ending at `end`. */
type GroupedMatches = {
  end: number;
  phrase: string;
  matches: IndicatorMatch[];
};

function groupMatches(
  tokens: { text: string }[],
  matches: IndicatorMatch[],
  start: number,
): GroupedMatches[] {
  const byEnd = new Map<number, IndicatorMatch[]>();
  for (const match of matches) {
    if (match.start !== start) continue;
    byEnd.set(match.end, [...(byEnd.get(match.end) ?? []), match]);
  }
  return [...byEnd]
    .sort(([a], [b]) => a - b)
    .map(([end, matches]) => ({
      end,
      phrase: tokens
        .slice(start, end + 1)
        .map((token) => token.text)
        .join("")
        .trim(),
      matches: matches.sort((a, b) => b.score - a.score),
    }));
}

function Token({ text, phrases }: { text: string; phrases: GroupedMatches[] }) {
  const trimmed = text.trimEnd();
  const hasTooltip = phrases.length > 0;
  const [tooltipActive, setTooltipActive] = useState(false);
  const { refs, floatingStyles, context } = Floating.useFloating({
    open: tooltipActive,
    onOpenChange: setTooltipActive,
    middleware: [Floating.offset(10), Floating.flip(), Floating.shift()],
    whileElementsMounted: Floating.autoUpdate,
  });
  const { getReferenceProps, getFloatingProps } = Floating.useInteractions([
    Floating.useHover(context, { enabled: hasTooltip, move: false }),
    Floating.useFocus(context, { enabled: hasTooltip }),
    Floating.useDismiss(context),
    Floating.useRole(context, { role: "tooltip" }),
  ]);

  return (
    <>
      <span
        className={`wb-token ${hasTooltip ? "has-tooltip" : ""}`}
        ref={(ref) => {
          refs.setReference(ref);
        }}
        {...getReferenceProps()}
      >
        {trimmed}
      </span>
      {hasTooltip && tooltipActive && (
        <div
          className="wb-tooltip"
          ref={(ref) => {
            refs.setFloating(ref);
          }}
          style={floatingStyles}
          {...getFloatingProps()}
        >
          {phrases.map(({ end, phrase, matches }) => (
            <div key={end}>
              <span className="wb-tooltip-phrase">{phrase}:</span>{" "}
              {matches
                .map((match) => `${match.type} (${String(match.score)})`)
                .join(", ")}
            </div>
          ))}
        </div>
      )}
      {text.slice(trimmed.length)}
    </>
  );
}

/** Clue tokens, each with a tooltip of the indicators starting there. */
export function ClueText({
  tokens,
  indicators,
}: {
  tokens: { text: string }[];
  indicators: IndicatorMatch[];
}) {
  return tokens.map((token, i) => (
    <Token
      key={i}
      text={token.text}
      phrases={groupMatches(tokens, indicators, i)}
    />
  ));
}
