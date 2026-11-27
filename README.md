# Outage Wire

A small, dark site that lists the latest outage headlines — power, internet, cloud, and service disruptions. It runs as a **single Cloudflare Worker** with [static assets](https://developers.cloudflare.com/workers/static-assets/) (free plan). There is no build step.

Headlines refresh four times a day at **9:00 AM, 12:00 PM, 5:00 PM, and 9:00 PM America/New_York**. A scheduled handler on the Worker pulls public Google News RSS feeds, dedupes stories, keeps the newest ~30 from the last 48 hours, and writes `{updated_at, items}` to a KV namespace (`HEADLINES`, key `latest`). The page loads `/api/headlines` and falls back to a seed file at `data/headlines.json` if the API is unreachable.

## What’s in the repo

```
public/                      # static assets served by the Worker
  index.html
  css/style.css
  js/app.js
  data/headlines.json        # seed file; the live list lives in KV
  _headers
src/
  worker.js                  # fetch() + scheduled() handlers
  headlines.js               # RSS parse, gate, category, severity
scripts/fetch_headlines.py   # optional local seed refresh (stdlib only)
wrangler.toml
package.json
tests/headlines.test.js
```

## Import this repository

You can stand this up as a new GitHub repo in either of these ways.

### Option A — Import repository

1. On GitHub, click **+** → **Import repository**.
2. Provide the source (a Git URL if you have pushed this repo somewhere, or use Option B if you only have this folder or zip).
3. Choose a name and create the import.

### Option B — Create a repo and push (works from this folder or zip)

```bash
# if you have the zip:
unzip outage-headlines.zip
cd outage-headlines

# the folder already has a git history on main; if you unpacked
# without .git, run: git init -b main && git add . && git commit -m "Initial Outage Wire site"

gh repo create outage-headlines --public --source=. --remote=origin --push
# or:
# git remote add origin git@github.com:YOUR_USER/outage-headlines.git
# git push -u origin main
```

## Deploy on Cloudflare

You need a Cloudflare account. The Worker, static assets, KV, and a single cron trigger all fit on the **free plan**.

### 1. Log in and install

```bash
npm install
npx wrangler login
```

### 2. Create the KV namespace and paste the id

```bash
npx wrangler kv namespace create HEADLINES
```

Copy the `id` it prints into `wrangler.toml`, replacing `REPLACE_WITH_YOUR_KV_NAMESPACE_ID`:

```toml
[[kv_namespaces]]
binding = "HEADLINES"
id = "your-id-here"
```

### 3. Deploy

```bash
npx wrangler deploy
```

Wrangler will publish the Worker and the files under `public/` and print a `*.workers.dev` URL. The first request to `/api/headlines` (or the next scheduled run) fetches the feeds and stores them in KV.

Locally, without deploying:

```bash
npm run dev
# then open http://localhost:8787
```

To exercise the cron handler in development:

```bash
npx wrangler dev --test-scheduled
curl "http://localhost:8787/__scheduled?cron=0+14+*+*+*"
curl http://localhost:8787/api/headlines
```

The scheduled handler still gates on the current America/New_York hour, so a test call only writes when that hour is 9, 12, 17, or 21. `npm test` runs the RSS parser and gate unit tests (including a live-feed check).

To refresh the seed file used as a fallback:

```bash
python3 scripts/fetch_headlines.py
```

### Custom domain

In the Cloudflare dashboard, open **Workers & Pages** → **outage-wire** → **Settings** → **Domains & Routes** (or **Triggers** → **Custom Domains**), add your domain, and follow the DNS instructions. If the domain is already on Cloudflare, you can usually attach it directly; otherwise add the CNAME (or apex record) that the dashboard shows and wait for the certificate to issue.

### Git-connected alternative (Workers Builds)

Instead of deploying from your laptop, connect the GitHub repo so Cloudflare [Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/) deploys on every push to `main`:

1. In **Workers & Pages** → **Create** → **Workers** (or your existing Worker) choose **Import a repository** / connect to Git.
2. Set the Worker name to `outage-wire` (or match `wrangler.toml`).
3. There is no build command and no separate output directory — Wrangler uses `public/` as configured in `wrangler.toml`.
4. Create the `HEADLINES` KV namespace if you have not already, bind it as `HEADLINES`, and make sure the id in `wrangler.toml` (or the dashboard binding) matches.

Cron triggers declared in `wrangler.toml` are applied on deploy. GitHub is only the source of the code; the Worker itself does the fetching.

### Free-tier limits

This project is sized for Cloudflare’s free plan:

| Limit | Free plan | This project |
|---|---|---|
| Requests | 100,000 per day | Page views + `/api/headlines` |
| KV writes | 1,000 per day | About 4 scheduled writes a day (plus a write if KV is empty on first request) |
| Cron triggers | 5 per Worker | 1 trigger (`0 1,2,13,14,16,17,21,22 * * *`) |
| CPU time per invocation | short (on the order of tens of milliseconds on the free plan) | Regex RSS parse is deliberately light; waiting on Google News does not count as CPU |

If traffic grows, the first thing that would matter is the daily request cap, not KV or cron.

### Change the refresh times

Cloudflare cron is **UTC**, and Eastern Time switches between EST (UTC−5) and EDT (UTC−4). This Worker fires at minute 0 of UTC hours `1, 2, 13, 14, 16, 17, 21, 22`, then only writes when the local hour in `America/New_York` is `9`, `12`, `17`, or `21`.

To pick different hours:

1. Edit `triggers.crons` in `wrangler.toml` so it includes the UTC hours that can land on each target local hour in both standard and daylight time.
2. Change `SLOT_HOURS` in `src/headlines.js` and `public/js/app.js` to the 24-hour local hours you want.
3. Update the header and footer copy in `public/index.html` and this README.

## JSON shape

`/api/headlines` and the seed file use the same shape:

```json
{
  "updated_at": "2026-11-27T14:00:00Z",
  "items": [
    {
      "title": "Headline",
      "source": "Reuters",
      "url": "https://...",
      "published": "2026-11-27T13:00:00Z",
      "category": "Power",
      "major": false
    }
  ]
}
```

Sources are public Google News RSS search queries for `outage`, `service outage OR down`, `power outage`, and `internet outage OR AWS outage OR Azure outage`. Categories are inferred as Cloud, Internet, Power, or Service; `major` is true when the title looks like a widespread or major event.

## License

Use and modify freely for your own site.
