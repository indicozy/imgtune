# Dev-server index probe: Next.js Server Component owners

Question: in `next dev` (Turbopack), do the React owners of rendered elements, including Server Components, resolve to
project files? The probe ran imgtune's own locate path on the Next fixture (`test/fixtures/next-app`, route
`/ae-en/eyeglasses`).

## Result

- **Client components** resolve through the owner trace and the bundle's source map, as before.
- **Server Components do not resolve** with the existing locate path. The owner names come through (`Page`, `Card`), but
  no file. The `locate-only` output has `component: ["Card"]` and a search hint, and no `file:line`.
- **Why:** React 19 dev no longer records `_debugSource` (it is `null` on every fiber). The owner's file is in its
  `_debugStack`, as frames such as `file:///<project>/.next/dev/server/chunks/ssr/<chunk>.js?N:line:col`. Those frames
  point at the server-side chunk, which the browser cannot fetch as a file, and `loadSourceMap` only fetches same-origin
  `http(s)` chunks. So the frame is dropped.
- **The fallback works:** the dev server serves the chunk's map at `/__nextjs_source-map?filename=<encoded file URL>`. Its
  `sources` name the project files (`components/Card.tsx`, and the route file `app/[store]/[...slug]/page.tsx`). The
  file names are percent-encoded, so `projectPath` must decode them before its path check.
- The RSC payload of the page has 55 debug (`D`) rows with component names, but they are not needed: the fibers already
  carry the frames.

## Consequences for the index

- Owner files come from the owner frames of every element with a box, resolved through the dev endpoint, not from the
  RSC payload.
- Astro, Vue and Svelte need no source map: each dev adapter reads the file path from the element.
- A page's owner set can be large, so the page script keeps each fiber once (a visited set), not once per element.
