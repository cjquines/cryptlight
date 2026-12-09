import * as fs from "node:fs/promises";
import * as path from "node:path";
import { IndicatorMatcher } from "../src/indicators.js";
import {
  calibrate,
  collectEntries,
  countEvidence,
  dedupe,
  DEFAULT_PRIOR,
  loadGeorgeho,
  loadManualLabels,
} from "./indicator-data.js";
import { distOutputDir, srcOutputDir } from "./util.js";

const collator = Intl.Collator("en", { sensitivity: "base" });

async function main() {
  const { labels, clues } = await loadGeorgeho();
  const entries = dedupe(await collectEntries(labels));
  const calibrated = calibrate(
    countEvidence(entries, labels, clues, await loadManualLabels()),
    DEFAULT_PRIOR,
  );
  calibrated.sort((a, b) =>
    collator.compare(a.lemmas.join(" "), b.lemmas.join(" ")),
  );

  const indicators = new IndicatorMatcher();
  for (const { lemmas, type, p } of calibrated) {
    indicators.insert(lemmas, type, Math.max(1, Math.round(p * 100)));
  }

  for (const dir of [srcOutputDir, distOutputDir]) {
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(
      path.join(dir, "indicators.txt"),
      indicators.dump().join("\n"),
      "utf-8",
    );
  }
}

await main();
