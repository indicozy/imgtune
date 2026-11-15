# Loading

The browser already knows how a page loads: which image is the largest thing on screen, which preloads it fetched and never
used, which video downloads a large file before anyone presses play, and which embed script runs on a page with no embed.
imgtune reads those facts at each viewport and reports the loading mistakes as `loading` findings, in a Loading group of the
text report.

## What is checked

- **The LCP image is lazy.** The largest contentful paint is an `<img>` with `loading="lazy"`. The fix is to remove the lazy
  attribute and add `fetchpriority="high"`. When the element is one of a repeated list, the fix says how many of its items
  are in the first viewport.
- **The LCP image has no priority.** It has no `fetchpriority="high"`, no preload, and it is found late: it is a CSS
  background, it is inserted by script (the document's response HTML does not name its file), or its request starts after
  the first two stylesheets and scripts have finished. An `<img>` gets `fetchpriority="high"`; a background or a
  script-inserted image gets a preload.
- **A video that loads a large file before play.** A `<video>` whose `preload` fetches on load (`auto`, `metadata`, or the
  default) and loads 500 KB or more, or has no poster or an empty one. The fix is `preload="none"` with a poster image.
  Autoplay videos are not checked: their file is their own claim already.
- **An unused preload.** A `<link rel="preload">` whose file nothing uses: a font whose face no rendered text uses, an image
  that no painted image or background uses, a script or stylesheet the page never requests. A preload used only at other
  viewports gets a `media` condition on the link.
- **An embed script with no embed.** The loader of X/Twitter, Instagram, TikTok or Facebook, loaded on a page with none of
  its embed markup and no visible iframe from the vendor. Its bytes are the script's plus its iframes'. It is labelled
  third-party: the vendor or the page owner decides.

Each finding names the viewports where it holds, and the element's `file:line` when `audit` resolves it.

## The numbers

- The LCP findings save no bytes: they are about when the image loads, so they sort first (LCP-path) in the group.
- A video's saving is the bytes it fetches on load. The unused preload's saving is the preloaded bytes at the views it is
  unused at.
- Each check reads what the browser did at the viewport. A view where a preload's media does not match is not judged.

## The fix

The finding's first line is the change: the attribute, the preload tag with its URL, the `preload="none"` and poster, or the
`media` condition. An agent can apply it without guessing the file.

## Limits

- The embed check knows four vendors (the list is in `src/embeds.ts`). Other embeds are not checked.
- A `modulepreload` is not checked for use. The browser does not say which module graph ran, so a preloaded module cannot
  be told unused.
- A font or an image preload that another finding already counts (the font's own finding, or the hidden-image check) keeps
  its place with no saving of its own, so the bytes are counted once.
- Only the LCP image is checked for script insertion. Its file is inserted when neither its path, its decoded path nor its file
  name is in the document's response HTML. An image the page builds from a JSON blob that names the file is not called
  inserted.
- The lateness of a request reads the browser's resource timing, which keeps a fixed number of entries per page view. On a
  very large page the LCP's own entry may be missing, and then the LCP is not called late.
- The media condition of a preload reads only `min-width` and `max-width` in px. Other conditions are taken as matching.
- `--no-resources` turns these checks off with the rest of the resource checks. See [Resources](/guide/resources) for the
  flags and the budget.
