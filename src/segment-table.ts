// The segments of a source map's generated lines, held in typed arrays. A map read as nested arrays cost about 40 bytes of V8
// heap per segment, and a scan keeps up to 64 parsed maps (512 with --index; see remote.ts MAX_MAPS_PER_SCAN), so a site
// with large bundles filled the heap. Here a segment costs 33 bytes outside the heap. The fields are the same doubles the decoder produces, so
// every lookup returns what the nested arrays returned.

/** The segments of one generated line, in order: [column] or [column, source index, source line, source column]. */
export type LineSegments = number[][];

/** Fields per segment: the column, then the source index, source line and source column (unset without a source). */
const FIELDS = 4;

/** One index section of a map, placed at its offset (see SegmentTable.join). */
export interface PlacedSection {
  table: SegmentTable;
  offsetLine: number;
  offsetColumn: number;
  /** Added to the source index of each segment of the section (its sources come after the earlier ones). */
  base: number;
}

/** A parsed source map's segments: line i holds the segments starts[i] .. starts[i + 1] - 1, as lineAt reads them. */
export class SegmentTable {
  /** The parts of a table (use SegmentTable.fromNested, SegmentTableBuilder or SegmentTable.join to make one). */
  constructor(
    private readonly starts: Uint32Array,
    private readonly fields: Float64Array,
    private readonly sourced: Uint8Array,
  ) {}

  /** The number of generated lines. */
  get lineCount(): number {
    return this.starts.length - 1;
  }

  /** The number of segments of line i (0-based), or 0 when there is no such line. */
  segmentCountOf(i: number): number {
    return this.hasLine(i) ? this.starts[i + 1] - this.starts[i] : 0;
  }

  /** The segments of line i (0-based), in order; undefined when there is no such line. */
  lineAt(i: number): LineSegments | undefined {
    if (!this.hasLine(i)) return undefined;
    const out: LineSegments = [];
    for (let s = this.starts[i]; s < this.starts[i + 1]; s++) {
      const column = this.fields[FIELDS * s];
      out.push(this.sourced[s] === 1 ? [column, this.fields[FIELDS * s + 1], this.fields[FIELDS * s + 2], this.fields[FIELDS * s + 3]] : [column]);
    }
    return out;
  }

  /**
   * The source of line i at a column: the last sourced segment that starts at or before `column`, read in order (the scan stops
   * at the first segment past the column). Undefined when no sourced segment is at or before it, or there is no such line.
   * Reads the fields in place, so a lookup on a long line allocates nothing.
   */
  sourceAt(i: number, column: number): { sourceIndex: number; sourceLine: number } | undefined {
    if (!this.hasLine(i)) return undefined;
    let best = -1;
    for (let s = this.starts[i]; s < this.starts[i + 1]; s++) {
      if (this.fields[FIELDS * s] > column) break;
      if (this.sourced[s] === 1) best = s;
    }
    if (best < 0) return undefined;
    return { sourceIndex: this.fields[FIELDS * best + 1], sourceLine: this.fields[FIELDS * best + 2] };
  }

  /** The table of nested lines (the shape lineAt returns). */
  static fromNested(lines: LineSegments[]): SegmentTable {
    const builder = new SegmentTableBuilder();
    for (const segments of lines) {
      for (const segment of segments) {
        if (segment.length >= 4) builder.add(segment[0], segment[1], segment[2], segment[3]);
        else builder.add(segment[0]);
      }
      builder.endLine();
    }
    return builder.build();
  }

  /**
   * The index sections of a map as one table: each section's lines start at its offset (its first line's columns move by the
   * offset column), and its source indices move by its base. A generated line gets the segments of every section that covers
   * it, in section order, sorted by column (a stable sort, as the nested form sorted them). Sections come in order of offset.
   */
  static join(sections: PlacedSection[]): SegmentTable {
    let lineTotal = 0;
    for (const s of sections) lineTotal = Math.max(lineTotal, s.offsetLine + s.table.lineCount);
    const counts = new Uint32Array(lineTotal);
    for (const s of sections) for (let i = 0; i < s.table.lineCount; i++) counts[s.offsetLine + i] += s.table.segmentCountOf(i);
    const starts = new Uint32Array(lineTotal + 1);
    for (let line = 0; line < lineTotal; line++) starts[line + 1] = starts[line] + counts[line];
    const total = starts[lineTotal];
    const fields = new Float64Array(FIELDS * total);
    const sourced = new Uint8Array(total);
    const cursor = starts.slice(0, lineTotal);
    for (const s of sections) {
      const t = s.table;
      for (let i = 0; i < t.lineCount; i++) {
        const target = s.offsetLine + i;
        for (let k = t.starts[i]; k < t.starts[i + 1]; k++) {
          const at = cursor[target]++;
          fields[FIELDS * at] = t.fields[FIELDS * k] + (i === 0 ? s.offsetColumn : 0);
          if (t.sourced[k] === 1) {
            sourced[at] = 1;
            fields[FIELDS * at + 1] = t.fields[FIELDS * k + 1] + s.base;
            fields[FIELDS * at + 2] = t.fields[FIELDS * k + 2];
            fields[FIELDS * at + 3] = t.fields[FIELDS * k + 3];
          }
        }
      }
    }
    for (let line = 0; line < lineTotal; line++) sortByColumn(starts[line], starts[line + 1], fields, sourced);
    return new SegmentTable(starts, fields, sourced);
  }

  private hasLine(i: number): boolean {
    return Number.isInteger(i) && i >= 0 && i < this.lineCount;
  }
}

/** Sorts the segments [from, to) of one line by column, stably: equal columns keep their order. */
function sortByColumn(from: number, to: number, fields: Float64Array, sourced: Uint8Array): void {
  if (to - from < 2) return;
  let ordered = true;
  for (let k = from + 1; k < to && ordered; k++) if (fields[FIELDS * (k - 1)] > fields[FIELDS * k]) ordered = false;
  if (ordered) return;
  const order = Array.from({ length: to - from }, (_, j) => from + j).sort((a, b) => fields[FIELDS * a] - fields[FIELDS * b] || a - b);
  const copy = new Float64Array(FIELDS * (to - from));
  const copySourced = new Uint8Array(to - from);
  order.forEach((from_, j) => {
    for (let f = 0; f < FIELDS; f++) copy[FIELDS * j + f] = fields[FIELDS * from_ + f];
    copySourced[j] = sourced[from_];
  });
  for (let j = 0; j < to - from; j++) {
    for (let f = 0; f < FIELDS; f++) fields[FIELDS * (from + j) + f] = copy[FIELDS * j + f];
    sourced[from + j] = copySourced[j];
  }
}

/** Appends segments line by line, then builds the table. */
export class SegmentTableBuilder {
  private fields = new Float64Array(FIELDS * 1024);
  private sourced = new Uint8Array(1024);
  private segments = 0;
  private readonly starts: number[] = [0];

  /** A segment: with no source (only the column), or with its source index, source line and source column. */
  add(column: number, sourceIndex?: number, sourceLine?: number, sourceColumn?: number): void {
    if (this.segments === this.sourced.length) this.grow();
    const at = FIELDS * this.segments;
    this.fields[at] = column;
    if (sourceIndex !== undefined) {
      this.fields[at + 1] = sourceIndex;
      this.fields[at + 2] = sourceLine as number;
      this.fields[at + 3] = sourceColumn as number;
      this.sourced[this.segments] = 1;
    }
    this.segments++;
  }

  /** Closes the current line; the next segments belong to the next line. */
  endLine(): void {
    this.starts.push(this.segments);
  }

  build(): SegmentTable {
    return new SegmentTable(Uint32Array.from(this.starts), this.fields.slice(0, FIELDS * this.segments), this.sourced.slice(0, this.segments));
  }

  private grow(): void {
    const size = this.sourced.length * 2;
    const fields = new Float64Array(FIELDS * size);
    fields.set(this.fields);
    const sourced = new Uint8Array(size);
    sourced.set(this.sourced);
    this.fields = fields;
    this.sourced = sourced;
  }
}
