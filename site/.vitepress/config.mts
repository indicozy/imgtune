import { defineConfig } from "vitepress";

const REPO = "https://github.com/indicozy/imgtune";

export default defineConfig({
  base: "/imgtune/",
  lang: "en-US",
  title: "ImgTune",
  titleTemplate: ":title | ImgTune",
  description:
    "Finds the wasted bytes on live pages (images, video, hidden downloads, fonts, compression, 3D and audio) and gives the fix for each, checked with SSIMULACRA2 and VMAF. Image and video fixes name the file and line when they resolve.",
  cleanUrls: false,
  appearance: true,
  lastUpdated: false,
  head: [
    ["link", { rel: "icon", href: "/imgtune/favicon.svg", type: "image/svg+xml" }],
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
  vite: {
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
    nav: [
      { text: "Demo", link: "/demo" },
      { text: "Replay", link: "/replay" },
      { text: "Guide", link: "/guide/", activeMatch: "/guide/" },
      { text: "Reference", link: "/reference/", activeMatch: "/reference/" },
      { text: "Study", link: "/study/", activeMatch: "/study/" },
      { text: "GitHub", link: REPO },
    ],
    sidebar: {
      "/guide/": [
        {
          text: "Guide",
          items: [
            { text: "Getting started", link: "/guide/getting-started" },
            { text: "Fix it with your agent", link: "/guide/fix-with-your-agent" },
            { text: "Scanning any site", link: "/guide/scanning-any-site" },
            { text: "Repo images and file mode", link: "/guide/repo-images" },
            { text: "CI action", link: "/guide/ci-action" },
            { text: "How the diff check finds pages", link: "/guide/pr-diff" },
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
          items: [{ text: "Results and method", link: "/study/" }],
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
      message: "FSL-1.1-MIT from 0.4.0 (each release becomes MIT after two years; 0.3.0 and earlier are MIT). Third-party code is listed in NOTICE.",
      copyright: "made by @indicozy",
    },
  },
});
