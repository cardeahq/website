# Cardea landing page

A static site built with Tailwind CSS v4 and HTMX. It needs no framework and no server-side code.

The page presents Cardea as a platform for secure agentic AI, in three parts: **Run** (`#sandbox`, remote agents
on Cardea Cloud), **Monitor** (`#observability`, agents, tools and tokens) and **Govern** (`#policies`, Rego policies).

## Develop

```sh
npm install
npm run dev      # copies vendor assets, watches CSS, serves on http://localhost:4173
```

Open the site over HTTP, not `file://`, because HTMX loads the tab panels from `public/partials/`.

## Build

```sh
npm run build    # writes public/assets/css/site.css and copies htmx + fonts
```

Deploy the `public/` directory to any static host.

## Layout

| Path | What it is |
| --- | --- |
| `src/input.css` | Tailwind entry: theme tokens (ink / keeper / signal palette), 12-column section grid, components, self-hosted fonts |
| `public/index.html` | The page |
| `public/partials/app-records.html` | Platform preview: audit log, one record per request through cardea-proxy (HTMX-loaded) |
| `public/partials/app-usage.html` | Platform preview, default view: tokens per day, agent and trigger, and tool calls (HTMX-loaded) |
| `public/assets/js/site.js` | Hero sandbox animation, sample-record generators for the platform views, tab sync, pilot-form fallback |

## Sovereignty by construction

Fonts (Archivo, JetBrains Mono) and htmx are vendored from npm into `public/assets/`.
The page loads nothing from third-party origins and sets no cookies. The only outbound request
is the pilot form, and only when a visitor submits it. Keep it that way: no Google Fonts, CDNs
or analytics snippets.

## Themes

The page follows the system setting (dark by default, light under `prefers-color-scheme: light`).
A three-state toggle in the header (light · system · dark) overrides it via `html[data-theme]`;
the choice is kept in `localStorage` (`cardea-theme`) and applied by an inline script before first paint.
All colours are tokens in `src/input.css`; the light values live in one `@media` block there.
SVG diagrams use hex colours in their markup, and CSS rules in the same file map each hex to a
token so they switch too. Headings use `text-ink-50`, not `text-white`, for the same reason.

## Hero animation

The hero diagram (`#hiw`) is an inline SVG in `index.html`: one agent session in a microVM, started from
the CLI, a gRPC client or Slack, with cardea-proxy as its only route out. The *Hero: one sandboxed session*
block in `site.js` animates it from a list of sample requests (`SCENARIOS`): allowed calls get a key from
the vault at the proxy, rule violations stop at the proxy, and direct connections, host file reads and
secret lookups fail inside the VM. It pauses when off-screen and renders a static state under
`prefers-reduced-motion`.

## Demo recording

`public/assets/demo/cardea-run.mp4` is a [VHS](https://github.com/charmbracelet/vhs) recording of the Cardea CLI:
`cardea run security-reviewer --env GIT_REF=feat/login`, then `cardea ls`. It shows commands and their output only,
with no `#` comments. It is recorded against a local control plane with the fake runtime, so the agent's output is
scripted; the caption under it on the page says so. Re-record it with the demo scripts: `record.sh REPO run` builds
the stack, pushes the agent off screen and records `cardea-run.mp4` (`record.sh REPO full` records the longer
version that also writes, validates and pushes the manifest). Then copy the MP4 here with
`ffmpeg -i in.mp4 -c copy -movflags +faststart cardea-run.mp4` (moves the index to the front so playback starts
before the download ends). The poster is the last frame: `ffmpeg -sseof -1 -i cardea-run.mp4 -frames:v 1 -q:v 4
cardea-run-poster.jpg`. The video plays muted while it is on screen and pauses when it leaves; with
`prefers-reduced-motion` it does not autoplay.

## Platform views

The platform window and the session trace show sample data. The audit log and usage data are generated
in `site.js`.

## To wire up before launch

- **Pilot form**: posts to [Web3Forms](https://web3forms.com), which emails `contact@cardeahq.com`.
  The access key in `index.html` is tied to that address
  (the key is public by design). If the post fails, `site.js` shows a `mailto:` fallback.
