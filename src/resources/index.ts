// The resource analyzers. Each stream adds one line here (see docs/superpowers/plans: the shared interface).
import type { OptInCheck } from "../checks.js";
import type { ResourceAnalyzer } from "./types.js";
import { analyzer as audio, offAnalyzer as audioOff } from "./audio.js";
import { analyzer as compression } from "./compression.js";
import { analyzer as favicon } from "./favicon.js";
import { analyzer as font } from "./font.js";
import { analyzer as lottie } from "./lottie.js";
import { analyzer as model } from "./model.js";
import { analyzer as svg } from "./svg.js";

export type { ResourceAnalyzer, ResourceFinding, ResourceKind, ResourceRecord, PageContext } from "./types.js";

/** Every analyzer the resource capture can want a body for (see capture.ts). */
export const ANALYZERS: ResourceAnalyzer[] = [compression, favicon, font, lottie, svg, model, audio];

/**
 * The analyzers of a run: the audio analyzer only with the audio check (--checks audio). Without it, the audio files a page
 * loads get one informational line each (audioOff), with no re-encode and no body.
 */
export function analyzersFor(checks: ReadonlySet<OptInCheck> | undefined): ResourceAnalyzer[] {
  const audioOn = checks?.has("audio") === true;
  return [compression, favicon, font, lottie, svg, model, audioOn ? audio : audioOff];
}
