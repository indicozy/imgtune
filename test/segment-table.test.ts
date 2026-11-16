// The compact segment table of a parsed source map (src/segment-table.ts) gives what the nested arrays gave: the reader below is
// the nested reader it replaced, copied as the reference, and random maps (negative deltas, equal and unsorted columns, segments
// with and without sources, index maps with overlapping sections) must read the same through both.
import { describe, expect, it } from "vitest";
import { decodeMappings, originalPosition, parseSourceMap, type SourceMapData } from "../src/locate.js";
import { SegmentTable } from "../src/segment-table.js";

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function vlq(value: number): string {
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

/** The nested reader the table replaced: one array of segments per generated line. */
function referenceDecode(mappings: string): number[][][] {
  const lines: number[][][] = [];
  let sourceIndex = 0;
  let sourceLine = 0;
  let sourceColumn = 0;
  for (const line of mappings.split(";")) {
    let generatedColumn = 0;
    const segments: number[][] = [];
    for (const segment of line.split(",")) {
      if (segment === "") continue;
      const values = decodeValues(segment);
      generatedColumn += values[0];
      const decoded = [generatedColumn];
      if (values.length >= 4) {
        sourceIndex += values[1];
        sourceLine += values[2];
        sourceColumn += values[3];
        decoded.push(sourceIndex, sourceLine, sourceColumn);
      }
      segments.push(decoded);
    }
    lines.push(segments);
  }
  return lines;
}

function decodeValues(segment: string): number[] {
  const values: number[] = [];
  let value = 0;
  let shift = 0;
  for (const ch of segment) {
    const digit = B64.indexOf(ch);
    value += (digit & 31) * 2 ** shift;
    if (digit & 32) {
      shift += 5;
    } else {
      const negative = value % 2 === 1;
      const magnitude = Math.floor(value / 2);
      values.push(negative ? -magnitude : magnitude);
      value = 0;
      shift = 0;
    }
  }
  return values;
}

/** The index-section join the table replaced: nested lines, each section moved by its offset, sorted by column per line. */
function referenceFlatten(sections: { line: number; column: number; sources: string[]; mappings: string }[]): { sources: string[]; lines: number[][][] } {
  const sources: string[] = [];
  const lines: number[][][] = [];
  let lastLine = 0;
  for (const section of sections) {
    if (section.line < lastLine) continue;
    lastLine = section.line;
    const base = sources.length;
    sources.push(...section.sources);
    const plain = referenceDecode(section.mappings);
    while (lines.length < section.line + plain.length) lines.push([]);
    plain.forEach((segments, i) => {
      const target = section.line + i;
      for (const segment of segments) {
        const moved = [...segment];
        if (i === 0) moved[0] += section.column;
        if (moved.length >= 4) moved[1] += base;
        lines[target].push(moved);
      }
    });
  }
  for (const segments of lines) segments.sort((x, y) => x[0] - y[0]);
  return { sources, lines };
}

/** A seeded generator, so a failure reproduces. */
function prng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

/** Random mappings: columns move both ways, some segments have no source, sources and lines carry across the string. */
function randomMappings(rand: () => number, lineCount: number): string {
  const lines: string[] = [];
  let sourceIndex = 0;
  let sourceLine = 0;
  let sourceColumn = 0;
  for (let i = 0; i < lineCount; i++) {
    const segments: string[] = [];
    const count = Math.floor(rand() * 6);
    let column = 0;
    for (let s = 0; s < count; s++) {
      column += Math.floor(rand() * 13) - 4;
      if (rand() < 0.25) {
        segments.push(vlq(column));
        continue;
      }
      sourceIndex = Math.max(0, sourceIndex + Math.floor(rand() * 5) - 2);
      sourceLine = Math.max(0, sourceLine + Math.floor(rand() * 7) - 3);
      sourceColumn = Math.max(0, sourceColumn + Math.floor(rand() * 9) - 4);
      segments.push(vlq(column) + vlq(sourceIndex) + vlq(sourceLine) + vlq(sourceColumn));
    }
    lines.push(segments.join(","));
  }
  return lines.join(";");
}

/** Every line of a table, as nested arrays (the reference's shape). */
function nested(table: SegmentTable): number[][][] {
  return Array.from({ length: table.lineCount }, (_, i) => table.lineAt(i) ?? []);
}

describe("the compact segment table of a parsed map", () => {
  it("decodes random mappings to the nested reader's segments, line by line", () => {
    const rand = prng(7);
    for (let round = 0; round < 40; round++) {
      const mappings = randomMappings(rand, 1 + Math.floor(rand() * 30));
      expect(decodeMappings(mappings)).toEqual(referenceDecode(mappings));
    }
  });

  it("keeps the empty lines of a mapping string and the lines past its last segment", () => {
    expect(decodeMappings("")).toEqual([[]]);
    expect(decodeMappings("AAAA;;AACA;")).toEqual(referenceDecode("AAAA;;AACA;"));
    const table = SegmentTable.fromNested([[[0, 0, 4, 2]], []]);
    expect(table.lineCount).toBe(2);
    expect(table.lineAt(2)).toBeUndefined();
    expect(table.lineAt(-1)).toBeUndefined();
    expect(table.lineAt(0.5)).toBeUndefined();
    expect(table.segmentCountOf(1)).toBe(0);
  });

  it("joins index sections as the nested join did, with equal and unsorted columns and overlapping lines", () => {
    const rand = prng(11);
    for (let round = 0; round < 25; round++) {
      const count = 1 + Math.floor(rand() * 4);
      const sections: { line: number; column: number; sources: string[]; mappings: string }[] = [];
      let line = 0;
      for (let s = 0; s < count; s++) {
        line += Math.floor(rand() * 4);
        const sources = Array.from({ length: 1 + Math.floor(rand() * 3) }, (_, k) => `src/s${s}_${k}.ts`);
        sections.push({ line, column: Math.floor(rand() * 20), sources, mappings: randomMappings(rand, 1 + Math.floor(rand() * 8)) });
      }
      const json = JSON.stringify({
        version: 3,
        sections: sections.map((s) => ({ offset: { line: s.line, column: s.column }, map: { version: 3, sources: s.sources, names: [], mappings: s.mappings } })),
      });
      const parsed = parseSourceMap(json) as SourceMapData;
      const expected = referenceFlatten(sections);
      expect(parsed.sources).toEqual(expected.sources);
      expect(nested(parsed.lines)).toEqual(expected.lines);
      for (let generated = 1; generated <= expected.lines.length; generated++) {
        for (let col = 1; col <= 25; col++) {
          expect(originalPosition(parsed, generated, col)).toEqual(referenceLookup(expected, generated, col));
        }
      }
    }
  });

  it("looks up the segment that covers a position, as the nested form did", () => {
    const map: SourceMapData = { sources: ["a.ts", "b.ts"], lines: SegmentTable.fromNested([[[0, 0, 9, 0], [10, 1, 11, 4]], []]) };
    expect(originalPosition(map, 1, 1)).toEqual({ source: "a.ts", line: 10 });
    expect(originalPosition(map, 1, 11)).toEqual({ source: "b.ts", line: 12 });
    expect(originalPosition(map, 2, 1)).toBeUndefined();
    expect(originalPosition(map, 3, 1)).toBeUndefined();
    expect(originalPosition(map, 0, 1)).toBeUndefined();
  });
});

/** originalPosition over the nested reference (the rule the table keeps). */
function referenceLookup(map: { sources: string[]; lines: number[][][] }, line: number, col: number): { source: string; line: number } | undefined {
  const segments = map.lines[line - 1];
  if (!segments) return undefined;
  let best: number[] | undefined;
  for (const segment of segments) {
    if (segment[0] > col - 1) break;
    if (segment.length >= 4) best = segment;
  }
  if (!best) return undefined;
  const source = map.sources[best[1]];
  if (source === undefined) return undefined;
  return { source, line: best[2] + 1 };
}
