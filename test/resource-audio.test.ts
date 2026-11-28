import { describe, expect, it, beforeAll, afterAll } from "vitest";
import { parseAudioProbeJson, probeFfmpeg, resetFfmpegProbe, runFfmpeg } from "../src/ffmpeg.js";
import { analyzer, offAnalyzer } from "../src/resources/audio.js";
import { analyzersFor } from "../src/resources/index.js";
import { runPhaseWith } from "../src/resources/phase.js";
import { anyAnalyzerWants, readResourceBody } from "../src/resources/capture.js";
import type { Response } from "playwright";
import type { Fetcher } from "../src/fetch.js";
import type { PageContext, ResourceRecord } from "../src/resources/types.js";

// Synthetic audio only: WAV and MP3 files are generated here with the system ffmpeg, so no site content is committed.

/** 16-bit PCM WAV of a sine tone; `identical` puts the same tone on both channels (mono content in a stereo file). */
function wavBytes(seconds: number, opts: { channels?: number; sampleRate?: number; identical?: boolean } = {}): Buffer {
  const channels = opts.channels ?? 2;
  const rate = opts.sampleRate ?? 44100;
  const frames = Math.round(seconds * rate);
  const dataLen = frames * channels * 2;
  const buf = Buffer.alloc(44 + dataLen);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataLen, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(channels, 22);
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * channels * 2, 28);
  buf.writeUInt16LE(channels * 2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(dataLen, 40);
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels; c++) {
      const freq = opts.identical || c === 0 ? 440 : 660;
      // Two tones with a little noise, so the encoders cannot shrink the file to nothing.
      const noiseSeed = opts.identical ? 0 : c * 104729;
      const v = 0.4 * Math.sin((2 * Math.PI * freq * i) / rate) + 0.05 * (((i * 7919 + noiseSeed) % 1000) / 1000 - 0.5);
      buf.writeInt16LE(Math.round(v * 32767), 44 + (i * channels + c) * 2);
    }
  }
  return buf;
}

const PAGE = "https://example.test/";

function record(url: string, body: Buffer | undefined, contentType: string, bytes = body?.length ?? 0): ResourceRecord {
  return {
    url,
    pageUrl: PAGE,
    viewport: "desktop",
    resourceType: "media",
    contentType,
    bytes,
    status: 200,
    thirdParty: false,
    body,
  };
}

function ctx(audio: PageContext["audio"] = []): PageContext {
  return {
    url: PAGE,
    viewport: { name: "desktop", width: 1440, height: 900, dpr: 1 },
    text: "",
    usedFonts: [],
    fontFaces: [],
    icons: [],
    audio,
    lottie: [],
    models: [],
  };
}

describe("parseAudioProbeJson", () => {
  it("reads codec, channels, rate and the container bitrate", () => {
    const probe = parseAudioProbeJson({
      streams: [{ codec_type: "audio", codec_name: "mp3", channels: 2, sample_rate: "44100", bit_rate: "128000" }],
      format: { duration: "12.5", bit_rate: "129000" },
    });
    expect(probe).toEqual({ codec: "mp3", channels: 2, sampleRate: 44100, bitrate: 129000, durationS: 12.5 });
  });

  it("falls back to the stream bitrate and a zero duration when the format gives neither", () => {
    const probe = parseAudioProbeJson({ streams: [{ codec_type: "audio", codec_name: "opus", channels: 1, bit_rate: "64000" }] });
    expect(probe).toEqual({ codec: "opus", channels: 1, bitrate: 64000, durationS: 0 });
  });

  it("returns undefined without an audio stream", () => {
    expect(parseAudioProbeJson({ streams: [{ codec_type: "video", codec_name: "h264" }] })).toBeUndefined();
    expect(parseAudioProbeJson({})).toBeUndefined();
  });
});

describe("audio wants()", () => {
  it("wants audio content types and audio file extensions", () => {
    expect(analyzer.wants(record("https://cdn.test/a.mp3", undefined, "audio/mpeg"))).toBe(true);
    expect(analyzer.wants(record("https://cdn.test/a.bin", undefined, "audio/wav"))).toBe(true);
    expect(analyzer.wants(record("https://cdn.test/sound.ogg", undefined, "application/octet-stream"))).toBe(true);
  });

  it("skips video, and HLS or DASH segments (adaptive streams are out of scope)", () => {
    expect(analyzer.wants(record("https://cdn.test/a.mp4", undefined, "video/mp4"))).toBe(false);
    expect(analyzer.wants(record("https://cdn.test/hls/x/audio/segments/1.aac", undefined, "audio/aac"))).toBe(false);
    expect(analyzer.wants(record("https://cdn.test/dash/a.m4s", undefined, "audio/mp4"))).toBe(false);
  });
});

describe("audio analyzer", () => {
  let hasFfmpeg = false;
  let mp3At128: Buffer = Buffer.alloc(0);
  let mp3At320: Buffer = Buffer.alloc(0);

  beforeAll(async () => {
    resetFfmpegProbe();
    hasFfmpeg = (await probeFfmpeg()).ffmpeg;
    if (!hasFfmpeg) return;
    const encode = async (bitrate: string): Promise<Buffer> => {
      const r = await runFfmpeg(
        [
          "-f", "lavfi", "-i", "sine=frequency=440:duration=6",
          "-f", "lavfi", "-i", "sine=frequency=660:duration=6",
          "-filter_complex", "[0][1]amerge=inputs=2,aformat=channel_layouts=stereo",
          "-c:a", "libmp3lame", "-b:a", bitrate, "-f", "mp3", "pipe:1",
        ],
        { timeoutMs: 60_000 },
      );
      return Buffer.from(r.stdout);
    };
    mp3At128 = await encode("128k");
    mp3At320 = await encode("320k");
  });

  afterAll(() => resetFfmpegProbe());

  it("re-encodes stereo WAV to Opus with a measured, estimated saving", async () => {
    if (!hasFfmpeg) return;
    const body = wavBytes(5);
    const [f] = await analyzer.analyze([record("https://cdn.test/intro.wav", body, "audio/wav")], ctx());
    expect(f).toBeDefined();
    expect(f.kind).toBe("audio");
    expect(f.id).toMatch(/^audio:[0-9a-f]{12}$/);
    expect(f.bytes).toBe(body.length);
    expect(f.savedBytes).toBeGreaterThan(body.length * 0.8);
    expect(f.estimate).toBe(true);
    expect(f.fix.join("\n")).toContain("libopus");
    expect(f.fix.join("\n")).toContain("-b:a 96k");
    expect(f.title).toContain("1411 kbps");
  });

  it("downmixes identical-channel stereo to mono", async () => {
    if (!hasFfmpeg) return;
    const body = wavBytes(5, { identical: true });
    const [f] = await analyzer.analyze([record("https://cdn.test/mono-in-stereo.wav", body, "audio/wav")], ctx());
    expect(f).toBeDefined();
    expect(f.fix.join("\n")).toContain("-ac 1");
    expect(f.fix.join("\n")).toContain("-b:a 64k");
    // The AAC fallback of a mono file is 64 kbps too, not the stereo 128 kbps.
    expect(f.fix.join("\n")).toContain("-ac 1 -c:a aac -b:a 64k");
  });

  it("leaves a 128 kbps stereo MP3 alone, with one informational line that it has no saving", async () => {
    if (!hasFfmpeg) return;
    const out = await analyzer.analyze([record("https://cdn.test/track.mp3", mp3At128, "audio/mpeg")], ctx());
    expect(out).toHaveLength(1);
    expect(out[0].savedBytes).toBe(0);
    expect(out[0].title).toMatch(/^audio track\.mp3: \d+ KB, no saving \(bitrate and channels within the target\)$/);
  });

  it("re-encodes a 320 kbps stereo MP3", async () => {
    if (!hasFfmpeg) return;
    const [f] = await analyzer.analyze([record("https://cdn.test/track.mp3", mp3At320, "audio/mpeg")], ctx());
    expect(f).toBeDefined();
    expect(f.savedBytes).toBeGreaterThan(0);
    expect(f.fix.join("\n")).toContain("libopus");
  });

  it("reports the eager download of an autoplay or preload=auto file, with the preload fix", async () => {
    if (!hasFfmpeg) return;
    const body = mp3At128;
    const audio = [{ src: "https://cdn.test/track.mp3", autoplay: false, loop: false, preload: "auto", muted: false, selector: "audio" }];
    const [f] = await analyzer.analyze([record("https://cdn.test/track.mp3", body, "audio/mpeg")], ctx(audio));
    expect(f).toBeDefined();
    expect(f.savedBytes).toBeGreaterThan(body.length * 0.98);
    expect(f.savedBytes).toBeLessThan(body.length * 1.02);
    expect(f.fix.join("\n")).toContain('preload="none"');
  });

  it("does not claim a saving for a lazy file that is already fetched lazily", async () => {
    if (!hasFfmpeg) return;
    const audio = [{ src: "https://cdn.test/track.mp3", autoplay: false, loop: false, preload: "none", muted: false, selector: "audio" }];
    const out = await analyzer.analyze([record("https://cdn.test/track.mp3", mp3At128, "audio/mpeg")], ctx(audio));
    expect(out).toHaveLength(1);
    expect(out[0].savedBytes).toBe(0);
    expect(out[0].title).toContain("no saving");
  });

  it("never throws on a body that is not audio", async () => {
    const out = await analyzer.analyze([record("https://cdn.test/x.mp3", Buffer.from("not audio at all"), "audio/mpeg")], ctx());
    expect(Array.isArray(out)).toBe(true);
    expect(out.every((f) => f.savedBytes >= 0)).toBe(true);
  });

  it("without ffmpeg, reports bytes and the extension only, with no saving", async () => {
    const saved = process.env.IMGTUNE_FFMPEG;
    process.env.IMGTUNE_FFMPEG = "/nonexistent/ffmpeg-for-test";
    resetFfmpegProbe();
    try {
      const body = wavBytes(2);
      const out = await analyzer.analyze([record("https://cdn.test/a.wav", body, "audio/wav")], ctx());
      expect(out.length).toBe(1);
      expect(out[0].savedBytes).toBe(0);
      expect(out[0].bytes).toBe(body.length);
      expect(out[0].fix.join("\n")).toContain("ffmpeg");
    } finally {
      if (saved === undefined) delete process.env.IMGTUNE_FFMPEG;
      else process.env.IMGTUNE_FFMPEG = saved;
      resetFfmpegProbe();
    }
  });
});

describe("the audio check (--checks audio)", () => {
  const VIEW = { name: "desktop", width: 1440, height: 900, dpr: 1, mobile: false };
  // No body and no fetch: the phase's fetcher is never asked for anything an audio analyzer needs.
  const fetcher = { get: async () => undefined } as unknown as Fetcher;
  const phase = (checks: Set<"audio" | "vector"> | undefined, resources: ResourceRecord[]) =>
    runPhaseWith(analyzersFor(checks), [{ viewport: VIEW, resources }], PAGE, { fetcher, allowPrivate: true });

  it("is off without --checks audio: the analyzer list has the informational one, and it reads no body", () => {
    expect(analyzersFor(undefined).at(-1)).toBe(offAnalyzer);
    expect(analyzersFor(new Set(["vector"])).at(-1)).toBe(offAnalyzer);
    expect(offAnalyzer.needsBody).toBe(false);
    expect(analyzersFor(new Set(["audio"])).at(-1)).toBe(analyzer);
  });

  it("with the check off, a page that loaded an audio file gets one informational line, with no claim", async () => {
    const findings = await phase(undefined, [record("https://example.test/tone.mp3", undefined, "audio/mpeg", 20 * 1024)]);
    const audio = findings.filter((f) => f.kind === "audio");
    expect(audio).toHaveLength(1);
    expect(audio[0]).toMatchObject({ kind: "audio", savedBytes: 0, estimate: false, bytes: 20 * 1024 });
    expect(audio[0].title).toBe("audio tone.mp3: 20 KB loaded on page load (audio checks are off; --checks audio measures it)");
    expect(audio[0].fix.join(" ")).not.toMatch(/saves|expected|~/);
    expect(audio[0].fix[0]).toContain("--checks audio");
  });

  it("with the check off, the informational line is kept even when a body was captured (none is read for it)", async () => {
    const wav = wavBytes(1);
    const findings = await phase(undefined, [record("https://example.test/tone.wav", wav, "audio/wav")]);
    const audio = findings.filter((f) => f.kind === "audio");
    expect(audio).toHaveLength(1);
    expect(audio[0].savedBytes).toBe(0);
    expect(audio[0].title).toContain("audio checks are off");
  });

  it("with the check on, the measuring analyzer runs (here: no body, so it says why it did not probe)", async () => {
    const findings = await phase(new Set(["audio"]), [record("https://example.test/tone.mp3", undefined, "audio/mpeg", 20 * 1024)]);
    const audio = findings.filter((f) => f.kind === "audio");
    expect(audio).toHaveLength(1);
    expect(audio[0].title).toContain("no body in the scan");
    expect(audio[0].title).not.toContain("checks are off");
  });

  it("a third-party audio file gets the vendor label, as any third-party finding does", async () => {
    const findings = await phase(undefined, [record("https://cdn.vendor.test/voice.mp3", undefined, "audio/mpeg", 8 * 1024)]);
    const audio = findings.find((f) => f.kind === "audio");
    expect(audio?.title).toBe("third-party (ask the vendor): audio voice.mp3: 8 KB loaded on page load (audio checks are off; --checks audio measures it)");
  });
});

describe("body capture follows the enabled analyzers (--checks audio)", () => {
  /** A response whose body the test can see being read. */
  function responseOf(bodyReads: { count: number }): Response {
    return {
      finished: async () => null,
      request: () => ({ sizes: async () => ({ responseBodySize: 20 * 1024 }) }),
      headers: () => ({}),
      body: async () => {
        bodyReads.count++;
        return Buffer.alloc(20 * 1024);
      },
    } as unknown as Response;
  }

  it("with the audio check off, no analyzer that is on wants the audio file's body", () => {
    const mp3 = record("https://example.test/tone.mp3", undefined, "audio/mpeg", 20 * 1024);
    expect(anyAnalyzerWants(mp3, analyzersFor(undefined))).toBe(false);
    expect(anyAnalyzerWants(mp3, analyzersFor(new Set(["audio"])))).toBe(true);
  });

  it("with the audio check off, readResourceBody reads no body; with it on, it reads one", async () => {
    const off = { count: 0 };
    const offRecord = record("https://example.test/tone.mp3", undefined, "audio/mpeg", 0);
    await readResourceBody(offRecord, responseOf(off), analyzersFor(undefined));
    expect(off.count).toBe(0);
    expect(offRecord.body).toBeUndefined();

    const on = { count: 0 };
    const onRecord = record("https://example.test/tone.mp3", undefined, "audio/mpeg", 0);
    await readResourceBody(onRecord, responseOf(on), analyzersFor(new Set(["audio"])));
    expect(on.count).toBe(1);
    expect(onRecord.body).toBeDefined();
  });
});
