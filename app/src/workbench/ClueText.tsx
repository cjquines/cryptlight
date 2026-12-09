import * as Floating from "@floating-ui/react";
import { type IndicatorMatch, indicatorTypes } from "cryptlight";
import { type CSSProperties, useState } from "react";

/** Below this score, a match is in the tooltip but not highlighted. */
const MIN_SCORE = 5;
/** At or above this score, a match is highlighted at full strength. */
const FULL_SCORE = 60;
/** Highlight strength of a match at `MIN_SCORE`. */
const MIN_STRENGTH = 0.2;

function strength(score: number): number {
  if (score < MIN_SCORE) return 0;
  const t = Math.min(1, (score - MIN_SCORE) / (FULL_SCORE - MIN_SCORE));
  return MIN_STRENGTH + (1 - MIN_STRENGTH) * t;
}

/** Indicator matches for one phrase. */
type Phrase = {
  start: number;
  end: number;
  text: string;
  matches: IndicatorMatch[];
};

/** Matches covering token `i`, by phrase, most likely first. */
function phrasesAt(
  tokens: { text: string }[],
  matches: IndicatorMatch[],
  i: number,
): Phrase[] {
  const byPhrase = new Map<string, Phrase>();
  for (const match of matches) {
    if (match.start > i || match.end < i) continue;
    const key = `${String(match.start)}-${String(match.end)}`;
    const phrase = byPhrase.get(key) ?? {
      start: match.start,
      end: match.end,
      text: tokens
        .slice(match.start, match.end + 1)
        .map((token) => token.text)
        .join("")
        .trim(),
      matches: [],
    };
    phrase.matches.push(match);
    byPhrase.set(key, phrase);
  }
  const phrases = [...byPhrase.values()];
  for (const phrase of phrases)
    phrase.matches.sort((a, b) => b.score - a.score);
  return phrases.sort((a, b) => b.matches[0].score - a.matches[0].score);
}

function Token({ text, phrases }: { text: string; phrases: Phrase[] }) {
  const trimmed = text.trimEnd();
  const hasTooltip = phrases.length > 0;
  const highlight = Math.max(
    0,
    ...phrases.flatMap((phrase) =>
      phrase.matches
        .filter((match) => indicatorTypes[match.type].syntax !== null)
        .map((match) => strength(match.score)),
    ),
  );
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
        style={{ "--strength": highlight } as CSSProperties}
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
          {phrases.map(({ start, end, text, matches }) => (
            <div key={`${String(start)}-${String(end)}`}>
              <span className="wb-tooltip-phrase">{text}:</span>{" "}
              {matches.map((match, i) => (
                <span key={match.type}>
                  {i > 0 && ", "}
                  <code>
                    {indicatorTypes[match.type].syntax ?? match.type}
                  </code>{" "}
                  {match.score}
                </span>
              ))}
            </div>
          ))}
        </div>
      )}
      {text.slice(trimmed.length)}
    </>
  );
}

/**
 * Clue tokens, highlighted by how likely an indicator covers them, each with
 * a tooltip of the indicators covering it.
 */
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
      phrases={phrasesAt(tokens, indicators, i)}
    />
  ));
}
