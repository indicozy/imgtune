import { defineConfig, type HeadConfig } from "vitepress";
import llmstxt from "vitepress-plugin-llms";

const REPO = "https://github.com/indicozy/imgtune";
// The docs are served at this URL in production. Canonical and social URLs always use it.
const DOCS_URL = "https://imgtune.indicozy.dev/docs/";

export default defineConfig({
  base: "/imgtune/",
  lang: "en-US",
  title: "ImgTune",
  titleTemplate: ":title | ImgTune",
  description:
    "Finds the wasted bytes on live pages (images, video, hidden downloads, fonts, compression, 3D and audio) and gives the fix for each, checked with SSIMULACRA2 and VMAF. Image and video fixes name the file and line when they resolve.",
  cleanUrls: false,
  sitemap: {
    hostname: DOCS_URL,
  },
  appearance: true,
  lastUpdated: false,
  head: [
    ["meta", { name: "theme-color", content: "#0B0F10" }],
    ["link", { rel: "preconnect", href: "https://fonts.googleapis.com" }],
    ["link", { rel: "preconnect", href: "https://fonts.gstatic.com", crossorigin: "" }],
    [
      "link",
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@500;600;700&family=Geist:wght@400;500;600&family=Geist+Mono:wght@400;500;600&display=swap",
      },
    ],
  ],
  // VitePress does not prefix head tags with the base, and `--base` can override the config value,
  // so the favicon href is computed from the resolved base at build time.
  // Canonical and social URLs always point at the public docs URL (DOCS_URL), whatever the build base.
  transformHead({ siteConfig, pageData }) {
    const icon: HeadConfig = ["link", { rel: "icon", href: `${siteConfig.site.base}brand/favicon.svg`, type: "image/svg+xml" }];
    if (pageData.isNotFound || pageData.relativePath === "404.md") return [icon];
    // index.md -> directory URL (guide/index.md -> guide/), other pages -> .html
    const path = pageData.relativePath.replace(/index\.md$/, "").replace(/\.md$/, ".html");
    const url = `${DOCS_URL}${path}`;
    const isArticle = /^(guide|study)\//.test(pageData.relativePath);
    const title = pageData.title || "ImgTune";
    const description = pageData.description || siteConfig.site.description;
    return [
      icon,
      ["link", { rel: "canonical", href: url }],
      ["meta", { property: "og:title", content: title }],
      ["meta", { property: "og:description", content: description }],
      ["meta", { property: "og:url", content: url }],
      ["meta", { property: "og:image", content: "https://imgtune.indicozy.dev/og.png" }],
      ["meta", { property: "og:site_name", content: "ImgTune" }],
      ["meta", { property: "og:type", content: isArticle ? "article" : "website" }],
      ["meta", { name: "twitter:card", content: "summary_large_image" }],
    ];
  },
  vite: {
    // llms.txt, llms-full.txt and one .md per page. The plugin takes its link base from the resolved Vite base,
    // which `vitepress build --base /docs/` sets, so links read https://imgtune.indicozy.dev/docs/...
    plugins: [
      llmstxt({
        domain: "https://imgtune.indicozy.dev",
        // 404 has no source file, but keep it out if one is ever added. demo and replay are interactive tools.
        ignoreFiles: ["404.md", "demo.md", "replay.md"],
      }),
    ],
    build: {
      // Keep the demo's WASM as separate files: the codecs must never be inlined into JS.
      assetsInlineLimit: 0,
    },
    worker: {
      format: "es",
    },
  },
  themeConfig: {
    siteTitle: "ImgTune",
    logo: { light: "/brand/mark.svg", dark: "/brand/mark-dark.svg" },
    nav: [
      { text: "Demo", link: "/demo" },
      { text: "Replay", link: "/replay" },
      { text: "Guide", link: "/guide/", activeMatch: "/guide/" },
      { text: "How it works", link: "/guide/how-it-works" },
      { text: "Reference", link: "/reference/", activeMatch: "/reference/" },
      { text: "Study", link: "/study/", activeMatch: "/study/" },
      { text: "Free audit", link: "https://imgtune.indicozy.dev/", target: "_self" },
      { text: "GitHub", link: REPO },
    ],
    sidebar: {
      "/guide/": [
        {
          text: "Guide",
          items: [
            { text: "Getting started", link: "/guide/getting-started" },
            { text: "Fix it with your agent", link: "/guide/fix-with-your-agent" },
            { text: "MCP server", link: "/guide/mcp-server" },
            { text: "HTTP API", link: "/guide/api" },
            { text: "Scanning any site", link: "/guide/scanning-any-site" },
            { text: "Repo images and file mode", link: "/guide/repo-images" },
            { text: "CI action", link: "/guide/ci-action" },
            { text: "How the diff check finds pages", link: "/guide/pr-diff" },
            { text: "How it works", link: "/guide/how-it-works" },
            { text: "How it measures", link: "/guide/how-it-measures" },
            { text: "Video and animated images", link: "/guide/video-and-gifs" },
            { text: "Loaded but not shown", link: "/guide/hidden-images" },
            { text: "Fonts", link: "/guide/fonts" },
            { text: "Vector art", link: "/guide/vector-art" },
            { text: "SVG files", link: "/guide/svg" },
            { text: "Lottie animations", link: "/guide/lottie" },
            { text: "3D models", link: "/guide/3d-models" },
            { text: "Audio", link: "/guide/audio" },
            { text: "Loading", link: "/guide/loading" },
            { text: "Resources", link: "/guide/resources" },
            { text: "Compression", link: "/guide/compression" },
            { text: "Favicons", link: "/guide/favicons" },
            { text: "JavaScript and CSS", link: "/guide/javascript-and-css" },

            { text: "Image loaders and CDNs", link: "/guide/loaders-and-cdns" },
            { text: "Limitations and FAQ", link: "/guide/limitations-and-faq" },
            { text: "Compared with other tools", link: "/guide/compared-with-other-tools" },
          ],
        },
      ],
      "/reference/": [
        {
          text: "Reference",
          items: [
            { text: "CLI commands and flags", link: "/reference/cli" },
            { text: "Output JSON fields", link: "/reference/output-json" },
          ],
        },
      ],
      "/study/": [
        {
          text: "Study",
          items: [
            { text: "Results and method", link: "/study/" },
            { text: "Earlier study (Oct 2026)", link: "/study/2026-10" },
          ],
        },
      ],
    },
    socialLinks: [{ icon: "github", link: REPO }],
    search: {
      provider: "local",
    },
    outline: { level: [2, 3], label: "On this page" },
    docFooter: { prev: "Previous", next: "Next" },
    footer: {
      message: "MIT License. Third-party code is listed in NOTICE.",
      copyright: "made by @indicozy",
    },
  },
});
