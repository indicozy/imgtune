// Test helpers for the JS weight modules: a source map builder (the inverse of the VLQ reader in src/locate.ts) that
// builds small generated bundles with known mappings.
import { parseSourceMap, type SourceMapData } from "../../src/locate.js";

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** One VLQ value. */
export function vlq(value: number): string {
  let v = value < 0 ? (-value << 1) | 1 : value << 1;
  let out = "";
  do {
    let digit = v & 31;
    v >>>= 5;
    if (v > 0) digit |= 32;
    out += B64[digit];
  } while (v > 0);
  return out;
}

/** A segment: [generatedColumn] (no source) or [generatedColumn, sourceIndex, sourceLine, sourceColumn], all 0-based. */
export type Segment = [number] | [number, number, number, number];

/** The `mappings` string of a list of lines of segments (columns sorted within a line). */
export function encodeMappings(lines: Segment[][]): string {
  let sourceIndex = 0;
  let sourceLine = 0;
  let sourceColumn = 0;
  return lines
    .map((segments) => {
      let column = 0;
      return segments
        .map((segment) => {
          let out = vlq(segment[0] - column);
          column = segment[0];
          if (segment.length === 4) {
            out += vlq(segment[1] - sourceIndex) + vlq(segment[2] - sourceLine) + vlq(segment[3] - sourceColumn);
            [sourceIndex, sourceLine, sourceColumn] = [segment[1], segment[2], segment[3]];
          }
          return out;
        })
        .join(",");
    })
    .join(";");
}

/** A plain source map, read back through parseSourceMap (so the test uses the same reader as the scan). */
export function sourceMap(sources: string[], lines: Segment[][]): SourceMapData {
  const json = JSON.stringify({ version: 3, sources, names: [], mappings: encodeMappings(lines) });
  const map = parseSourceMap(json);
  if (map === undefined) throw new Error("test source map did not parse");
  return map;
}
