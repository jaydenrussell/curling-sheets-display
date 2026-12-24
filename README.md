# Curling Sheets Display

A full-screen, mobile-friendly curling sheet display that pulls the Simcoe Curling Club schedule from its public page and shows the current and next draw, times, and the day's games.

The display is a plain static HTML page with no build step or framework. It can be hosted on any static or flat website: GitHub Pages, Netlify, Cloudflare Pages, S3, nginx, cPanel, Vercel, or a plain folder behind any web server.

## Files

| Path | Purpose |
| --- | --- |
| `sheets-display.html` | The display. Schedule parser, current/next draw, times column, layout, settings, caching, and refresh are inline. |
| `index.html` | Optional redirect to `sheets-display.html`. |
| `static/` | Supporting CSS/JS, fonts, and brand assets used by the display. |
| `site-config.json` | Optional shared settings file beside the page. Edit it directly on a flat static host. |
| `api/ccm-proxy.mjs` | Optional Fetch API handler that fetches the public CCM page server-side with CORS. Works as a Vercel function or in any runtime that calls `default.fetch(request)`. |
| `api/site-config.mjs` | Optional Fetch API handler for saving/reading shared defaults. Also works as a Vercel function or in any Fetch-compatible runtime. |
| `worker/ccm-proxy.js` | Optional Cloudflare Worker version of the schedule proxy. |
| `test/` | Local tests for the proxy and settings handlers. |

## Hosting on any static or flat site

Copy these files into any folder served over HTTP:

- `sheets-display.html`
- `static/`
- `index.html` (optional)
- `site-config.json` (optional; defaults are built into the HTML if it is missing)

No build step is required. The deployment references are relative by default, so the display works at a domain root or in any subfolder.

Two server-side capabilities are optional:

1. **Schedule fetching:** The club site does not send CORS headers, so browsers cannot usually read it directly. Point `CCM_PROXY_URL` at a proxy you control (for example the included Cloudflare Worker or a serverless function). Without one, the page still loads and you can use **Choose saved page** or paste the schedule HTML.
2. **Saving shared defaults:** On a flat static host with no server code, edit `site-config.json` beside the page (or the built-in defaults in `sheets-display.html`), or set `SITE_DEFAULTS` on any serverless host. To enable the one-time **Save as defaults** button in Customize, point `SITE_CONFIG_URL` at a compatible endpoint such as `api/site-config.mjs` on any host. Every visitor can still customize and save settings for their own browser without a server.

### Deployment URLs

These constants near the top of the main script in `sheets-display.html` control where the optional helpers live:

```js
var CCM_PROXY_URL = 'api/ccm-proxy?url=';
var SITE_CONFIG_URL = 'api/site-config';
var SITE_CONFIG_STATIC_URL = 'site-config.json';
```

| Constant | Default | Notes |
| --- | --- | --- |
| `CCM_PROXY_URL` | `api/ccm-proxy?url=` | Relative to the page, so it resolves next to the HTML. Use an absolute URL if your proxy is on another host. Leave empty to skip proxying. |
| `SITE_CONFIG_URL` | `api/site-config` | GET/POST endpoint for saved shared defaults. Use an absolute URL when the endpoint is on another host; CORS is allowed. |
| `SITE_CONFIG_STATIC_URL` | `site-config.json` | Shared JSON file read when the save endpoint has no saved config or does not exist. |

When the HTML and helper are on different domains, use absolute URLs, for example:

```js
var CCM_PROXY_URL = 'https://<worker-name>.<subdomain>.workers.dev/?url=';
var SITE_CONFIG_URL = 'https://<your-project>.vercel.app/api/site-config';
```

The schedule proxy and settings endpoints both return `Access-Control-Allow-Origin: *`, so cross-origin use works. Keep the HTML on HTTPS and the helper on HTTPS.

## Deploying on Vercel (or any Fetch API host)

The repository is ready to import into Vercel as-is:

1. Push the repository to GitHub and import it in Vercel.
2. Use the repository root as the Root Directory with no build command. `api/` and `sheets-display.html` must stay beside each other.
3. Deploy. Open `https://<your-project>.vercel.app/` (redirects to `sheets-display.html`) or `https://<your-project>.vercel.app/sheets-display.html`.

The default relative URLs above point at `api/ccm-proxy` and `api/site-config` on the same host. For another platform, mount or adapt the files in `api/` to your runtime's Fetch handler. They use only standard `Request`/`Response`/`fetch` APIs and `node:crypto`/`node:fs`.

### Test the CCM proxy directly

Open this in a browser, replacing the hostname if needed:

```text
https://<your-project>.vercel.app/api/ccm-proxy?url=https%3A%2F%2Fsimcoecurlingclub.ca%2Findex.php%3Foption%3Dcom_curling%26view%3Dtss%26layout%3Dscreen%26tmpl%3Dcomponent_only
```

You should get the club page HTML. JSON errors mean:

- `{"error":"Host not allowed"}` — the target is not in `ALLOWED_HOSTS`.
- `{"error":"Missing url"}` / `Invalid url` — the URL or encoding is wrong.
- `{"error":"Upstream fetch failed"}` — the upstream fetch failed.
- `404` — wrong path or the handler was not deployed.
- `405` — wrong HTTP method.

In DevTools → Network, confirm the schedule request goes to your `CCM_PROXY_URL` and returns HTML. Hard-reload or clear the page cache if an old schedule is shown; today's schedule is cached for up to five minutes.

## Global defaults vs. personal settings

Shared defaults are the starting layout for every viewer. Each visitor can also personalize the display for their own browser without changing what anyone else sees:

- **Global/shared defaults** come from the save endpoint (`SITE_CONFIG_URL`), `site-config.json` beside the page, `SITE_DEFAULTS` on the server, or `HTML_DEFAULTS_TRYO` / `HTML_DEFAULTS_CCM_URL` baked into `sheets-display.html`.
- **Personal settings** are previewed in **⚙ Customize** and saved per browser with **Save my settings** (stored in `localStorage`). They override the shared defaults only on that browser. **Discard** reverts unsaved previews, and **Reset to shared defaults** clears the browser's saved settings.
- With no saved personal settings, a browser always shows only the shared defaults (or the built-in starter layout while no shared defaults exist).

Shared defaults are resolved in this order:

1. `SITE_DEFAULTS` environment variable on the settings endpoint (locked; saving from the page is disabled while it is set).
2. Configuration saved through `SITE_CONFIG_URL`.
3. `site-config.json` beside `sheets-display.html`.
4. `HTML_DEFAULTS_TRYO` / `HTML_DEFAULTS_CCM_URL` in `sheets-display.html`.
5. The built-in starter layout (`STARTER_TRYO` / `STARTER_CCM_URL`).

### First run (no shared defaults yet)

If none of the sources above provides shared defaults, the first visit opens **Customize** with a prompt to set them up:

- When the save endpoint is available, the visitor can customize the layout and use **Save as defaults** with the admin password. Once saved, the defaults exist everywhere and the **Save as defaults** control is hidden on later loads.
- If saving is not available (a flat static host with no endpoint), Customize explains how to set defaults by editing `site-config.json`, the HTML variables, or the server environment. Personal **Save my settings** still works in that browser.

The endpoint is polled about once a minute. New shared defaults apply to open displays that have no personal saved settings and no unsaved preview in progress; unsaved previews are never overwritten.

The checked-in `site-config.json` contains the default values so a flat static host has one file to edit. It uses this shape:

```json
{
  "config": {
    "dark": true,
    "theme": "snow"
  }
}
```

Any omitted keys fall back to the built-in defaults. A partial file is fine.

| Setting | Key | Default | What it controls |
| --- | --- | --- | --- |
| Dark mode | `dark` | `true` | Dark screen for signage / mobile. |
| Holiday theme | `theme` | `"snow"` | Seasonal theme (`snow`, `thanksgiving`, `halloween`, `remembrance`, `valentine`, `stpatricks`, `easter`, or empty). |
| Club communications | `ad` | `true` | Show the club communications panel beside the sheets. |
| Communications URL | `adUrl` | Simcoe club article URL | Page or image shown in the communications panel. |
| Communications side | `sidePos` | `"left"` | `left` or `right`. |
| Communications width | `sideW` | `33` | Percent of screen width (`25`, `33`, or `50` from the UI). |
| Fit to panel | `adFit` | `true` | Fit the side content to the panel instead of cropping. |
| Communications zoom | `adZoom` | `1.5` | Scale factor for the side page (`0.3` to `5`). |
| Time and draw location | `place` | `"top"` | `top` bar or `box` in the middle. |
| Sheet count | `sheets` | `null` | `null` means auto (from CCM); or `1`–`8` for preview/source data. |
| Sheet labels | `letters` | `"0"` | `"0"` numbers or `"1"` letters. |
| Game times | `times` | `true` | Show the times column. |
| Times position | `timesSide` | `"left"` | `left` or `right`. |
| House amount | `hs` | `50` | How much of each house is shown (`50`, `75`, `100`). |
| House colors | `houses` | `false` | Show the colored house graphics. |
| Sheet logos | `logos` | `false` | Show sheet logos when available. |
| Characters | `pop` | `true` | Seasonal characters peeking out. |
| Ticker | `msg` | `false` | Scrolling safety ticker. |
| Next-draw preview | `next` | `false` | Preview mode toggle for the next draw. |
| CCM screen URL | `ccmUrl` | Simcoe `component_only` screen URL | Schedule source loaded through `CCM_PROXY_URL`. |

### Flat static host: edit `site-config.json`

1. Open `site-config.json` beside `sheets-display.html`.
2. Change the values inside `"config"`.
3. Upload/commit the file. Every viewer without personal saved settings gets the new values on reload (or within about a minute if already open).

Customize previews changes on the current screen, **Save my settings** keeps them for that browser, **Discard** reverts the preview, and **Reset to shared defaults** removes the browser's personal copy. Saving shared defaults from the page requires a save endpoint; on a purely static site the page stays read-only for shared defaults.

### Enable Save as defaults (optional server endpoint)

`api/site-config.mjs` handles GET and POST for shared defaults. It needs two environment variables on its host:

- `SITE_CONFIG_PASSWORD` — the admin password typed into Customize. It is never stored in the repository or returned by the API.
- One shared storage backend:
  - `GITHUB_TOKEN` — simplest option; a fine-grained GitHub token with **Contents: Read and write** access to the repository. Optional: `GITHUB_REPO` (default `jaydenrussell/curling-sheets-display`), `GITHUB_BRANCH` (default `main`), `GITHUB_CONFIG_PATH` (default `site-config.json`). Saving commits the JSON file to the repo.
  - Upstash Redis / Vercel KV REST — set `KV_REST_API_URL` + `KV_REST_API_TOKEN` (or `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN`). Saving writes the JSON payload to the configured key.
  - `SITE_CONFIG_LOCAL_FILE` — a writable server file for local testing; disabled when `VERCEL` is set.

Optionally set `SITE_DEFAULTS` to a JSON object of shared defaults (for example `{"dark":true,"theme":"snow"}` or `{"config":{...}}`) to lock defaults from the environment. While set, the endpoint returns those defaults and page saving is disabled. `SITE_CONFIG_KEY` overrides the storage key for local tests.

Without a password or backend configured, GET still works, personal customization/saving still works in each browser, and the first-run prompt reports how to set shared defaults.

API contract for another backend:

- `GET <SITE_CONFIG_URL>` → `{ "config": { ... } | null, "saveEnabled": true|false, "source": "env"|... }`.
- `POST <SITE_CONFIG_URL>` with `Content-Type: application/json`, `x-admin-password: <password>`, and body `{ "config": { ... } }` → `{ "ok": true, "config": { ... } }`.
- `OPTIONS` returns CORS preflight headers (`Access-Control-Allow-Origin: *`). Errors return `{ "error": "..." }` with a non-2xx status. Config is validated on the server.

## Running locally

Serve the folder over HTTP rather than opening `sheets-display.html` as a `file://` URL:

```powershell
npx serve .
```

Then open `http://localhost:3000/sheets-display.html`. This is a flat static setup: `site-config.json` is read, `api/` handlers are not running, personal **Save my settings** works in the browser, and shared **Save as defaults** is unavailable. Use “Choose saved page” or paste the HTML if no proxy is running, or run the handlers through a Fetch-capable dev server/adapter and set the constants to their URLs.

## Tests

From this directory:

```powershell
node --test test/
```

`test/ccm-proxy.test.mjs` covers the allowed host, blocked host, preflight, missing URL, non-GET request, HTTPS enforcement, and upstream failure. `test/site-config.test.mjs` covers shared defaults save/load, password checks, rate limiting, validation, CORS, `SITE_DEFAULTS`, disabled saving, and the KV and GitHub storage backends.

## Notes

- The schedule page is public. The proxy does not forward cookies.
- The display does not use public CORS proxies or analytics/tracking scripts. It calls only the configured `CCM_PROXY_URL`.
- The proxy allowlist is intentionally narrow. To use another club, add its host to `ALLOWED_HOSTS` in `api/ccm-proxy.mjs` or `worker/ccm-proxy.js`.
- `STARTER_TRYO` and `STARTER_CCM_URL` in `sheets-display.html` are the built-in starter layout. `HTML_DEFAULTS_TRYO` / `HTML_DEFAULTS_CCM_URL` are unset (`null` / `""`) by default; fill them in to bake shared defaults into the HTML.
- Never commit real admin passwords or tokens. Environment variables belong in your host's settings, not in this repository.
- Check your hosting plan's terms, including Vercel plan limits, if this is a commercial deployment.
