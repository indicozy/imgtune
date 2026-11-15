# imgtune in CI

The composite action at the root of the repository scans the images of pages and comments the result on the pull
request. One comment per pull request is created, then updated on each push. It is identified by a hidden marker,
`<!-- imgtune-scan -->`.

The action has two modes. `full` (the default) scans the URLs as they are. `diff` checks only the pages that a pull
request's change can affect, compares them with the base branch's scan, and comments what the change added, grew,
fixed or touched. See "Diff mode" below.

## Inputs

| input | default | meaning |
| --- | --- | --- |
| `urls` | required in full mode | page URLs, separated by newlines or spaces. In diff mode, one origin, sitemap or page URL |
| `mode` | `full` | `full`, or `diff` (see "Diff mode") |
| `base` | the pull request's base branch | diff mode: the branch the change merges into. Required on a `deployment_status` event, which has none |
| `base-scan` | `imgtune-base` | diff mode: the artifact name prefix; the base scan of a commit is `<base-scan>-<sha>` |
| `max-pages` | `30` | diff mode: the most pages picked (1 to 500) |
| `fail-on-added` | none | diff mode: exit 3 when the added and grew KB per view, summed over the pages, are over this value |
| `pages-file` | none | diff mode: a URL list with a reason per line (`url  # why`), passed as `--urls-from`; its URLs are scanned too |
| `dev-command` | none | a command that starts a dev server for the code (for example `npm run dev`), run in the background before the scan |
| `dev-origin` | `http://localhost:3000` | the origin `dev-command` serves; it is the scan's target when `dev-command` is given |
| `fail-over` | none | exit 3 when a page's exact + est. share is above this percentage |
| `comment` | `true` | post or update the pull request comment (see below for which pull request). Never on a push |
| `viewports` | all six | comma-separated viewport names |
| `checks` | none | opt-in checks to turn on, comma-separated: `audio`, `vector` or `all` (see `scan --checks`) |
| `github-token` | `github.token` | token that posts the comment and lists the artifacts |
| `comment-author` | `github-actions[bot]` | login whose comments the action may update |

The action updates only a comment that this login wrote and that starts with the marker, so a commenter cannot make it
edit their own text. When you pass a custom `github-token` (a GitHub App or a PAT), set `comment-author` to that
account's login: the action cannot look it up from the token.

The job's result is the scan's exit code: 0 when it passed, 3 when a `fail-over` budget or a `fail-on-added` limit was
exceeded, 1 or 2 when the scan itself failed (2 when Chromium is missing, or the diff's inputs are wrong).

## Which pull request gets the comment

- On a `pull_request` event, the comment goes to that pull request.
- On any other event (for example `deployment_status`, which Vercel sends for each preview), the action looks up the
  open pull request of the commit (`github.event.deployment_status.deployment.sha`, or `github.sha`). If there is none,
  it logs a line and posts nothing; the scan result still sets the job's exit code.
- On a `push`, nothing is commented. A push to the default branch stores its base scan (diff mode) and writes the job
  summary.

## Diff mode

Diff mode needs the history: `actions/checkout` must use `fetch-depth: 0`, or the action cannot find the merge base and
stops with the reason. Without that, the default `fetch-depth: 1` checkout is shallow.

On a pull request (or a `deployment_status` event, for a preview), the action:

1. finds the merge base of the change with the base branch (`git fetch origin <base>`);
2. looks for the base scan of that commit, then of its ancestors, at most 50 commits back, as the artifact
   `<base-scan>-<sha>`. It takes the newest unexpired one;
3. runs `check --since <merge-base>` with `--base-scan` on that artifact. Without an artifact the diff runs with no base:
   the report then has the touched and untouched findings only, and a warning says so;
4. posts the diff in the one comment: the headline first (`This change: +X KB per view on N pages (added A, grew G),
   fixed F KB`), then the added and grew findings with their hints, then the fixed ones. The findings in the code the
   change touched are in a collapsed block.

On a push to the default branch, the action:

1. diffs the push against the previous head (`github.event.before`), using that head's base artifact when it exists. The
   result goes to the job summary;
2. runs a full check and uploads its folder as the artifact `<base-scan>-<sha>`, so the next pull request has a base.

The artifact is kept for the retention period of the repository's artifacts (90 days by default). A base scan from
before a change to the scanned pages' code is still a valid base: the diff compares the scan's pages, not the code.

`pages-file` lets an agent (or a previous step) add the pages the mapping cannot see. Each line is a URL, optionally
followed by `# why`; the reason shows in the report as `agent: why`. The diff then scans the file's URLs in place of the
target.

## Permissions

```yaml
permissions:
  contents: read
  pull-requests: write
  deployments: read # the deployment_status examples only
  actions: read # diff mode: lists and downloads the base scan artifacts
```

## Example: a merge job and a pull request job (diff mode)

Diff mode takes two workflows. The merge job runs when a change lands on the default branch: it stores the base scan.
The pull request job runs for each preview or pull request and compares with the base.

### The merge job (push to the default branch)

```yaml
name: imgtune base
on:
  push:
    branches: [main]

permissions:
  contents: read
  actions: read

jobs:
  base:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0 # the previous head and its base scan are found in the history
      - uses: indicozy/imgtune@main
        with:
          mode: diff
          urls: https://shop.example # the production origin: one URL, the sitemap is read from it
          comment: "false"
```

### The pull request job, for Vercel previews

Vercel reports each successful preview as a `deployment_status` event. The preview's URL is the scan's target, and the
base is the branch the preview's change merges into.

```yaml
name: imgtune diff preview
on:
  deployment_status:

permissions:
  contents: read
  actions: read
  pull-requests: write
  deployments: read

jobs:
  diff:
    if: github.event.deployment_status.state == 'success'
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          ref: ${{ github.event.deployment.sha }}
          fetch-depth: 0
      - uses: indicozy/imgtune@main
        with:
          mode: diff
          base: main
          urls: ${{ github.event.deployment_status.environment_url }}
          fail-on-added: "50"
```

The comment goes to the open pull request of the deployed commit.

### The pull request job, with `next start` on the runner

This job runs on the pull request itself: it builds the app, starts it on the runner, and diffs it against the base.

```yaml
name: imgtune diff local
on:
  pull_request:

permissions:
  contents: read
  actions: read
  pull-requests: write

jobs:
  diff:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: actions/setup-node@v4
        with:
          node-version: 20
      - run: npm ci
      - run: npm run build
      - name: Start the app on the runner
        run: |
          npx next start -p 3000 > "$RUNNER_TEMP/next.log" 2>&1 &
          for i in $(seq 60); do
            curl -fsS http://127.0.0.1:3000/ > /dev/null && exit 0
            sleep 1
          done
          cat "$RUNNER_TEMP/next.log"
          exit 1
      - uses: indicozy/imgtune@main
        with:
          mode: diff
          urls: http://127.0.0.1:3000/
```

The merge job's base scan was made from production; this job's head is the runner's build. Both scans use the same
settings, so the diff compares like with like. A different setting (another `checks` or `viewports`) is refused with the
reason, and the base is then scanned again with the same flags.

## Example: Vercel previews (full mode)

Vercel reports each successful preview as a `deployment_status` event, so the scan runs on the preview's own URL.

```yaml
name: imgtune preview
on:
  deployment_status:

permissions:
  contents: read
  pull-requests: write
  deployments: read

jobs:
  scan:
    # Vercel reports a preview as a successful deployment_status event; scan the URL it reports.
    # The comment goes to the open pull request of the deployed commit.
    if: github.event.deployment_status.state == 'success'
    runs-on: ubuntu-latest
    steps:
      - uses: indicozy/imgtune@main
        with:
          urls: ${{ github.event.deployment_status.environment_url }}
          fail-over: "5"
```

The comment goes to the open pull request of the deployed commit. If the commit has no open pull request (for example
a deploy from a branch with no PR), the job logs that and posts nothing.

## Example: a local build on the runner (full mode)

This workflow builds the app, starts `next start` on the runner, and scans it on localhost. It comments on the pull
request.

```yaml
name: imgtune local build
on:
  pull_request:

permissions:
  contents: read
  pull-requests: write

jobs:
  scan:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
      - run: npm ci
      - run: npm run build
      - name: Start the app on the runner
        run: |
          npx next start -p 3000 > "$RUNNER_TEMP/next.log" 2>&1 &
          for i in $(seq 60); do
            curl -fsS http://127.0.0.1:3000/ > /dev/null && exit 0
            sleep 1
          done
          cat "$RUNNER_TEMP/next.log"
          exit 1
      - uses: indicozy/imgtune@main
        with:
          urls: |
            http://127.0.0.1:3000/
            http://127.0.0.1:3000/products
          fail-over: "5"
```

The action builds itself on first use (`pnpm install` and `pnpm run build` in its own folder) and installs Chromium
with `pnpm exec playwright install --with-deps chromium`. Expect a minute or two of setup per run.

## Notes

- Pull requests from forks get a read-only token, so the comment step fails for them. The scan still runs and the
  budget still applies.
- `dist/` is not committed. The action builds it, so the repository needs no build output.
- The comment lists the top five groups per page, with the current and suggested `sizes`. Page text is shown in code
  spans, so a page cannot inject links or mentions into the comment.
- Below the tables, a collapsed "Fix hints for your AI agent" section lists the top ten fix hints across the pages, one
  line each, inside a fenced block after a line that says the content is data. Each value is capped, JSON-quoted and escaped, so it cannot inject HTML, links, mentions or a closing fence. The comment
  stays under GitHub's 65,536-character limit: the hints are left out first, then the text is cut, and the comment says so.
- `dev-command` starts the server and waits for its origin. The index of the dev server (the chunks and sources each page
  loads, which maps a changed file to the pages that use it without a base scan) is a later step, marked as a TODO in the
  action.
