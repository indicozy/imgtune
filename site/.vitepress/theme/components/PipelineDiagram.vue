<template>
  <!-- The path of one URL through a scan. Static SVG: all colours come from VitePress variables. -->
  <div class="pd-wrap">
    <svg
      class="pd-svg"
      viewBox="0 0 710 1128"
      role="img"
      aria-labelledby="pd-title pd-desc"
      xmlns="http://www.w3.org/2000/svg"
    >
      <title id="pd-title">The path of one URL through ImgTune</title>
      <desc id="pd-desc">
        The command imgtune scan starts the flow. A robots.txt check comes first. A disallowed page gets the status
        robots. A headless Chromium then loads the page at six viewports and records every response. A challenge page
        gets the status blocked, with no retry. A page that ends on another site gets the status redirected. The
        recorded load feeds two columns. The left column is the image pipeline: the image inventory, the loader and
        the original, and the re-encodes with the quality search, gated by SSIMULACRA2. Then come the savings, groups,
        records and hints. The right column holds the other checks on the same load: the loaded but not shown check,
        the loading checks, the resource analyzers (compression, fonts, SVG, Lottie, 3D models, audio and favicons) and
        the JavaScript and CSS coverage. Both columns end in one JSON file per page in .imgtune/scan. After all pages,
        three phases run once per run. The media phase encodes 2-second clips with ffmpeg and checks them with VMAF
        and a SSIMULACRA2 guard. The vector phase traces flat images to SVG, and it is opt-in. The JavaScript and CSS
        pass compares the pages. Their results go back into the JSON file of each page.
        Later, on a dev server, a separate step finds the file and line of each image.
      </desc>

      <defs>
        <marker id="pd-arrow" markerUnits="userSpaceOnUse" markerWidth="10" markerHeight="10" refX="9" refY="5" orient="auto">
          <path class="pd-head" d="M1 1 L9 5 L1 9 Z" />
        </marker>
        <marker id="pd-arrow-warn" markerUnits="userSpaceOnUse" markerWidth="10" markerHeight="10" refX="9" refY="5" orient="auto">
          <path class="pd-head-warn" d="M1 1 L9 5 L1 9 Z" />
        </marker>
      </defs>

      <!-- Main flow: boxes x 24..354, centre 189, gap 30 -->
      <g class="pd-flow">
        <line x1="189" y1="75" x2="189" y2="104" />
        <line x1="189" y1="145" x2="189" y2="174" />
        <line x1="189" y1="272" x2="189" y2="301" />
        <line x1="189" y1="399" x2="189" y2="428" />
        <line x1="189" y1="488" x2="189" y2="517" />
        <line x1="189" y1="637" x2="189" y2="666" />
        <line x1="189" y1="726" x2="189" y2="755" />
        <line x1="189" y1="815" x2="189" y2="859" />
        <!-- The recorded load also feeds the other checks (right column, centre 539) -->
        <path d="M354 264 H539 V301" />
        <line x1="539" y1="399" x2="539" y2="428" />
        <line x1="539" y1="526" x2="539" y2="555" />
        <line x1="539" y1="672" x2="539" y2="701" />
        <line x1="392" y1="786" x2="355" y2="786" />
      </g>
      <text class="pd-edge" x="446" y="280" text-anchor="middle">the same recorded load</text>

      <!-- Exits to a page status -->
      <g class="pd-exit">
        <line x1="354" y1="125" x2="519" y2="125" />
        <line x1="354" y1="205" x2="519" y2="205" />
        <line x1="354" y1="243" x2="519" y2="243" />
      </g>
      <text class="pd-cap" x="570" y="100" text-anchor="middle">status</text>
      <text class="pd-edge" x="436" y="118" text-anchor="middle">disallowed</text>
      <text class="pd-edge" x="436" y="198" text-anchor="middle">challenge page</text>
      <text class="pd-edge" x="436" y="236" text-anchor="middle">ends on another site</text>
      <g class="pd-pill">
        <rect x="520" y="112" width="100" height="26" rx="13" />
        <text x="570" y="129.5" text-anchor="middle">robots</text>
        <rect x="520" y="192" width="100" height="26" rx="13" />
        <text x="570" y="209.5" text-anchor="middle">blocked</text>
        <rect x="520" y="230" width="100" height="26" rx="13" />
        <text x="570" y="247.5" text-anchor="middle">redirected</text>
      </g>
      <text class="pd-edge" x="630" y="209">no retry</text>

      <!-- 1 -->
      <rect class="pd-box" x="24" y="16" width="330" height="59" rx="8" />
      <text class="pd-title pd-mono" x="42" y="42">imgtune scan &lt;url&gt;</text>
      <text class="pd-file" x="42" y="61">src/cli.ts, src/remote.ts</text>

      <!-- 2 -->
      <rect class="pd-box" x="24" y="105" width="330" height="40" rx="8" />
      <text class="pd-title" x="42" y="130">robots.txt check</text>

      <!-- 3 -->
      <rect class="pd-box" x="24" y="175" width="330" height="97" rx="8" />
      <text class="pd-title" x="42" y="201">Headless Chromium, six viewports</text>
      <text class="pd-detail" x="42" y="220">Load, read the LCP, scroll, wait</text>
      <text class="pd-detail" x="42" y="239">Record every response</text>
      <text class="pd-file" x="42" y="258">src/browser.ts, src/config.ts</text>

      <!-- 4 -->
      <rect class="pd-box" x="24" y="302" width="330" height="97" rx="8" />
      <text class="pd-title" x="42" y="328">Image inventory</text>
      <text class="pd-detail" x="42" y="347">Rendered width x DPR = needed pixels</text>
      <text class="pd-detail" x="42" y="366">srcset candidates, the right candidate</text>
      <text class="pd-file" x="42" y="385">src/remote.ts, src/candidates.ts</text>

      <!-- 5 -->
      <rect class="pd-box" x="24" y="429" width="330" height="59" rx="8" />
      <text class="pd-title" x="42" y="455">Loader and original</text>
      <text class="pd-file" x="42" y="474">src/loaders.ts</text>

      <!-- 6, with the SSIMULACRA2 gate -->
      <rect class="pd-box" x="24" y="518" width="330" height="119" rx="8" />
      <text class="pd-title" x="42" y="544">Re-encodes (sharp) and quality search</text>
      <text class="pd-file" x="42" y="563">src/encode.ts, src/search.ts</text>
      <rect class="pd-gate" x="36" y="575" width="306" height="50" rx="6" />
      <text class="pd-gate-title" x="50" y="596">Gated by SSIMULACRA2 (CPU or GPU)</text>
      <text class="pd-file" x="50" y="614">src/metric.ts, src/gpu.ts</text>

      <!-- 7 -->
      <rect class="pd-box" x="24" y="667" width="330" height="59" rx="8" />
      <text class="pd-title" x="42" y="693">Savings, groups, records, hints</text>
      <text class="pd-file" x="42" y="712">src/images.ts, src/hints.ts</text>

      <!-- 8: output -->
      <rect class="pd-box pd-out" x="24" y="756" width="330" height="59" rx="8" />
      <text class="pd-title" x="42" y="782">One JSON file per page</text>
      <text class="pd-file" x="42" y="801">.imgtune/scan/</text>

      <!-- The other checks: boxes x 392..686 -->
      <rect class="pd-box" x="392" y="302" width="294" height="97" rx="8" />
      <text class="pd-title" x="408" y="328">Loaded but not shown</text>
      <text class="pd-detail" x="408" y="347">Four reads: 1 s apart, after a scroll</text>
      <text class="pd-detail" x="408" y="366">One more read in the dark scheme</text>
      <text class="pd-file" x="408" y="385">src/remote.ts, src/theme-pair.ts</text>

      <rect class="pd-box" x="392" y="429" width="294" height="97" rx="8" />
      <text class="pd-title" x="408" y="455">Loading</text>
      <text class="pd-detail" x="408" y="474">LCP image lazy or found late</text>
      <text class="pd-detail" x="408" y="493">Video and unused preloads, embeds</text>
      <text class="pd-file" x="408" y="512">src/loading.ts</text>

      <rect class="pd-box" x="392" y="556" width="294" height="116" rx="8" />
      <text class="pd-title" x="408" y="582">Resource analyzers</text>
      <text class="pd-detail" x="408" y="601">Compression, fonts, SVG, Lottie,</text>
      <text class="pd-detail" x="408" y="620">3D models, audio, favicons</text>
      <text class="pd-detail" x="408" y="639">Heavy work: 60 s per run</text>
      <text class="pd-file" x="408" y="658">src/resources/</text>

      <rect class="pd-box" x="392" y="702" width="294" height="97" rx="8" />
      <text class="pd-title" x="408" y="728">JavaScript and CSS coverage</text>
      <text class="pd-detail" x="408" y="747">Unused bytes per file and module</text>
      <text class="pd-detail" x="408" y="766">Duplicates, polyfills, unminified</text>
      <text class="pd-file" x="408" y="785">src/js/</text>

      <!-- After all pages: three phases, once per run -->
      <rect class="pd-aside" x="24" y="860" width="662" height="176" rx="8" />
      <text class="pd-cap" x="42" y="883">After all pages, once per run</text>

      <rect class="pd-box" x="36" y="894" width="206" height="108" rx="8" />
      <text class="pd-sub" x="48" y="916">1. Media phase</text>
      <text class="pd-edge" x="48" y="935">2 s clips of video and GIFs</text>
      <text class="pd-edge" x="48" y="952">ffmpeg: AV1, H.264, WebP</text>
      <text class="pd-edge" x="48" y="969">VMAF + SSIMULACRA2 guard</text>
      <text class="pd-file" x="48" y="988">src/media-phase.ts</text>

      <rect class="pd-box" x="252" y="894" width="206" height="108" rx="8" />
      <text class="pd-sub" x="264" y="916">2. Vector phase</text>
      <text class="pd-edge" x="264" y="935">Flat images traced to SVG</text>
      <text class="pd-edge" x="264" y="952">SSIMULACRA2 at half size</text>
      <text class="pd-edge" x="264" y="969">Opt-in: <tspan class="pd-mono">--checks vector</tspan></text>
      <text class="pd-file" x="264" y="988">src/vector-phase.ts</text>

      <rect class="pd-box" x="468" y="894" width="206" height="108" rx="8" />
      <text class="pd-sub" x="480" y="916">3. JavaScript and CSS</text>
      <text class="pd-edge" x="480" y="935">Compares the pages:</text>
      <text class="pd-edge" x="480" y="952">code that did not run,</text>
      <text class="pd-edge" x="480" y="969">code loaded everywhere</text>
      <text class="pd-file" x="480" y="988">src/js/run-level.ts</text>

      <text class="pd-detail" x="42" y="1022">The results go back into the JSON file of each page</text>

      <!-- Outside the scan -->
      <rect class="pd-aside" x="24" y="1052" width="662" height="60" rx="8" />
      <text class="pd-cap" x="42" y="1075">Later, on a dev server</text>
      <text class="pd-detail" x="42" y="1096"><tspan class="pd-mono">file:line</tspan> for each image</text>
      <text class="pd-file" x="373" y="1096">src/locate-only.ts</text>
    </svg>
  </div>
</template>

<style scoped>
.pd-wrap {
  margin: 20px 0 12px;
  max-width: 100%;
  overflow-x: auto;
  font-family: var(--vp-font-family-base);
}

.pd-svg {
  display: block;
  width: 100%;
  min-width: 640px;
  height: auto;
}

.pd-box {
  fill: var(--vp-c-bg-soft);
  stroke: var(--vp-c-divider);
  stroke-width: 1;
}

.pd-out {
  stroke: var(--vp-c-text-2);
  stroke-width: 1.5;
}

.pd-gate {
  fill: var(--vp-c-brand-soft);
  stroke: var(--vp-c-brand-1);
  stroke-width: 1;
}

.pd-aside {
  fill: none;
  stroke: var(--vp-c-divider);
  stroke-width: 1;
  stroke-dasharray: 5 4;
}

.pd-flow line,
.pd-flow path {
  fill: none;
  stroke: var(--vp-c-text-2);
  stroke-width: 1.5;
  marker-end: url(#pd-arrow);
}

.pd-exit line {
  stroke: var(--vp-c-warning-1);
  stroke-width: 1.5;
  marker-end: url(#pd-arrow-warn);
}

.pd-head {
  fill: var(--vp-c-text-2);
}

.pd-head-warn {
  fill: var(--vp-c-warning-1);
}

.pd-pill rect {
  fill: var(--vp-c-warning-soft);
  stroke: var(--vp-c-warning-1);
  stroke-width: 1;
}

.pd-pill text {
  fill: var(--vp-c-warning-1);
  font-family: var(--vp-font-family-mono);
  font-size: 12.5px;
  font-weight: 500;
}

.pd-title {
  fill: var(--vp-c-text-1);
  font-size: 15px;
  font-weight: 600;
}

.pd-sub {
  fill: var(--vp-c-text-1);
  font-size: 13.5px;
  font-weight: 600;
}

.pd-gate-title {
  fill: var(--vp-c-brand-1);
  font-size: 13.5px;
  font-weight: 600;
}

.pd-detail {
  fill: var(--vp-c-text-2);
  font-size: 13px;
}

.pd-edge {
  fill: var(--vp-c-text-2);
  font-size: 12px;
}

.pd-cap {
  fill: var(--vp-c-text-2);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}

.pd-file,
.pd-mono {
  font-family: var(--vp-font-family-mono);
}

.pd-file {
  fill: var(--vp-c-text-2);
  font-size: 11.5px;
}
</style>
