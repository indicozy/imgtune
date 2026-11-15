#!/usr/bin/env bash
# An end-to-end diff check on the Next fixture (test/fixtures/next-app), with a real `next dev` server and a real browser.
#
# It runs the fixture in place (Turbopack refuses a symlinked node_modules, so the fixture installs its own), makes a base
# check of its one page, makes a scratch git repo copy of the fixture under .imgtune/test-repos/e2e-next with a commit that
# changes components/Card.tsx (the head), and runs `check --since HEAD~1 --base-scan <base>` against the dev server.
#
# It changes the fixture for the run and puts it back on exit: Card.tsx is restored from a copy, and the public/ folder of
# test card images and the .next folder are removed. The dev server is stopped by its PID. Needs python3 with Pillow (for the
# images), pnpm, Chromium for Playwright (npx playwright install chromium), and a built CLI (pnpm run build).
#
# Usage: scripts/e2e-diff-next.sh            (prints the picked page, the classes and the headline; writes .imgtune/e2e-diff-next)
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
FIXTURE="$ROOT/test/fixtures/next-app"
WORK="$ROOT/.imgtune/test-repos/e2e-next"
OUT="$ROOT/.imgtune/e2e-diff-next"
CLI="$ROOT/dist/cli.js"
CARD="$FIXTURE/components/Card.tsx"
# The owner's heavy-work prefix (pinned, low priority), when the ai-resources tool exists; otherwise nothing.
PREFIX=""
if command -v ai-resources >/dev/null 2>&1; then PREFIX=$(ai-resources prefix); fi

[ -f "$CLI" ] || { echo "build first: pnpm run build" >&2; exit 2; }
rm -rf "$OUT" && mkdir -p "$OUT"
cp "$CARD" "$OUT/Card.orig.tsx"

DEV_PID=""
cleanup() {
  if [ -n "$DEV_PID" ]; then pkill -P "$DEV_PID" 2>/dev/null || true; kill "$DEV_PID" 2>/dev/null || true; fi
  cp "$OUT/Card.orig.tsx" "$CARD"
  rm -rf "$FIXTURE/.next"
  if [ "${CREATED_PUBLIC:-0}" = "1" ]; then rm -rf "$FIXTURE/public"; fi
}
trap cleanup EXIT

if [ ! -d "$FIXTURE/node_modules" ]; then (cd "$FIXTURE" && $PREFIX pnpm install --frozen-lockfile); fi

# Card images: eight measurable JPEGs, in the fixture (served by the dev server) and in the scratch repo.
python3 - "$OUT/images" <<'PY'
import os, random, sys
from PIL import Image
out = sys.argv[1]
os.makedirs(out, exist_ok=True)
random.seed(7)
for i in range(1, 9):
    im = Image.new("RGB", (800, 800))
    px = im.load()
    for x in range(800):
        for y in range(800):
            px[x, y] = ((x * i) % 256, (y * 2) % 256, (x + y + random.randint(0, 40)) % 256)
    im.save(os.path.join(out, f"p{i}.jpg"), quality=95)
Image.new("RGB", (120, 120), (200, 40, 40)).save(os.path.join(out, "logo.jpg"), quality=95)
PY
[ -e "$FIXTURE/public" ] || CREATED_PUBLIC=1
mkdir -p "$FIXTURE/public/img" && cp "$OUT"/images/*.jpg "$FIXTURE/public/img/"

PORT=$(node -e "const s=require('net').createServer().listen(0,()=>{console.log(s.address().port);s.close()})")
URL="http://localhost:$PORT/ae-en/eyeglasses"
(cd "$FIXTURE" && $PREFIX pnpm exec next dev -p "$PORT" > "$OUT/dev.log" 2>&1 & echo $! > "$OUT/dev.pid")
DEV_PID=$(cat "$OUT/dev.pid")
for _ in $(seq 1 60); do
  [ "$(curl -s -o /dev/null -w '%{http_code}' --max-time 120 "$URL")" = "200" ] && break
  sleep 5
done
[ "$(curl -s -o /dev/null -w '%{http_code}' --max-time 120 "$URL")" = "200" ] || { echo "the dev server did not serve $URL" >&2; exit 1; }

# The scratch repo: the fixture as the base commit.
rm -rf "$WORK" && mkdir -p "$WORK"
(cd "$FIXTURE" && tar --exclude=node_modules --exclude=.next -cf - .) | (cd "$WORK" && tar -xf -)
git -C "$WORK" init -q -b main
git -C "$WORK" -c user.name=imgtune -c user.email=imgtune@example.test -c commit.gpgsign=false add -A
git -C "$WORK" -c user.name=imgtune -c user.email=imgtune@example.test -c commit.gpgsign=false commit -q -m "base"

# The base check.
(cd "$WORK" && $PREFIX node "$CLI" check "$URL" --out "$OUT/base") > "$OUT/base.log" 2>&1

# The head change: Card.tsx renders its image at quality 75 (an allowed quality) instead of 90, in the fixture and the scratch repo.
sed -i 's/quality={90}/quality={75}/' "$CARD"
cp "$CARD" "$WORK/components/Card.tsx"
git -C "$WORK" -c user.name=imgtune -c user.email=imgtune@example.test -c commit.gpgsign=false commit -qam "head: Card quality 75"
for _ in $(seq 1 30); do
  curl -s --max-time 120 "$URL" | grep -q 'q=75' && break
  sleep 5
done

# The diff check, against the base folder.
(cd "$WORK" && $PREFIX node "$CLI" check "$URL" --since HEAD~1 --base-scan "$OUT/base" --out "$OUT/head") > "$OUT/head.log" 2>&1
echo "--- base: $(grep -o 'imgtune check: .*' "$OUT/base.log")"
echo "--- head: $(grep -o 'imgtune check: .*' "$OUT/head.log")"
sed -n '/^This change:/,/^$/p' "$OUT/head.log" | head -3
node -e "
const m = require('$OUT/head/run.json'); const d = m.diff; const c = {};
for (const f of d.findings) c[f.class] = (c[f.class] || 0) + 1;
console.log('pages:', JSON.stringify(d.pages));
console.log('classes:', JSON.stringify(c));
console.log('unmapped:', JSON.stringify(d.unmapped), 'siteWide:', JSON.stringify(d.siteWide));
"
