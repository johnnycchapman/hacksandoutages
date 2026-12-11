# Outage Wire

A dark news-ticker site that shows the latest outage headlines — power, internet, cloud, and service disruptions — in **four slowly scrolling rows** (left, right, left, right). Click a headline to pause all four rows and pop it up; click it again to open the article; click outside (or press Escape) to resume.

It runs as a **single Cloudflare Worker with static assets** on the **free plan**:

- `public/` holds the static site (HTML, CSS, JS, and a seed `data/headlines.json`).
- `src/worker.js` serves the site, serves `GET /api/headlines`, and runs on a cron schedule.
- A cron trigger refreshes headlines four times a day at **9:00 AM, 12:00 PM, 5:00 PM, and 9:00 PM America/New_York**. The scheduled handler pulls public Google News RSS feeds, dedupes stories, keeps the newest ~30 from the last 48 hours, and writes `{updated_at, items}` to the KV namespace bound as **`HEADLINES`** (key `latest`).
- The page loads `/api/headlines` from KV. If that request fails (for example when the files are opened on a plain static host), it falls back to the seed file `data/headlines.json`.

Repository: `johnnycchapman/hacksandoutages`. Worker name: `outage-wire`.

## What’s in the repo

```
public/                      # static assets served by the Worker
  index.html                 # ticker page (css/js cache-bust ?v=5)
  css/style.css
  js/app.js                  # ticker + pop-up; fetches /api/headlines, falls back to data/headlines.json
  data/headlines.json        # seed / fallback data
  _headers                   # cache rules for static assets
src/
  worker.js                  # fetch() + scheduled() handlers
  headlines.js               # RSS parse, NY-hour gate, category, severity
scripts/fetch_headlines.py   # optional: refresh the seed file locally (stdlib only)
wrangler.toml                # Worker name, assets, KV binding, cron trigger
package.json
tests/headlines.test.js
```

## Cloudflare setup (free plan)

You need a free Cloudflare account. Nothing below requires a paid plan.

### Settings that must match

| Setting | Value |
|---|---|
| Worker name | `outage-wire` |
| Git repository | `johnnycchapman/hacksandoutages`, branch `main` |
| Root directory | `/` (repo root, where `wrangler.toml` lives) |
| Deploy command | `npx wrangler deploy` |
| Build command | none (leave empty) |
| Static assets directory | `./public` (set in `wrangler.toml`) |
| KV binding name (variable name) | `HEADLINES` |
| KV key written by the Worker | `latest` |
| Cron trigger | `0 1,2,13,14,16,17,21,22 * * *` (UTC) |

### 1. Create the KV namespace

In the Cloudflare dashboard: **Storage & databases → KV → Create a namespace** (older dashboards: **Workers & Pages → KV**). Name it `HEADLINES` and create it. Copy the **namespace ID**.

Or with the CLI (after `npx wrangler login`):

```bash
npx wrangler kv namespace create HEADLINES
```

### 2a. Deploy from GitHub (Workers Builds)

1. In the dashboard go to **Workers & Pages → Create → Import a repository** (Workers Builds).
2. Connect GitHub and choose `johnnycchapman/hacksandoutages`.
3. Set the project/Worker name to **`outage-wire`**, production branch `main`, root directory `/`.
4. Build command: leave empty. Deploy command: `npx wrangler deploy`.
5. Save and deploy. The first deploy creates the Worker.
6. Open the `outage-wire` Worker → **Settings → Bindings → Add → KV namespace**. Set **Variable name** to `HEADLINES` and select the `HEADLINES` namespace. Save (this redeploys the Worker).
   - Alternative: paste the namespace ID into `wrangler.toml` in place of `REPLACE_WITH_YOUR_KV_NAMESPACE_ID` and commit; the next build picks it up.
7. Open **Settings → Trigger events / Triggers → Cron Triggers** and confirm `0 1,2,13,14,16,17,21,22 * * *` is listed. `wrangler deploy` applies the cron from `wrangler.toml`.

Every later push to `main` is built and deployed automatically.

### 2b. Deploy with the Wrangler CLI

```bash
git clone https://github.com/johnnycchapman/hacksandoutages.git
cd hacksandoutages
npm install
npx wrangler login
npx wrangler kv namespace create HEADLINES     # skip if created in the dashboard
```

Paste the printed ID into `wrangler.toml`:

```toml
[[kv_namespaces]]
binding = "HEADLINES"
id = "your-namespace-id-here"
```

Then deploy:

```bash
npx wrangler deploy
```

Wrangler prints the `https://outage-wire.<your-subdomain>.workers.dev` URL. Open it; the first request to `/api/headlines` fetches the feeds, stores them in KV, and returns them.

### 3. Check it

- `https://outage-wire.<your-subdomain>.workers.dev/` shows the four ticker rows.
- `https://outage-wire.<your-subdomain>.workers.dev/api/headlines` returns JSON with `updated_at` and `items`.
- Worker → **Bindings** shows `HEADLINES` (KV) and `ASSETS`.
- Worker → **Observability / Logs** shows the cron runs. `npx wrangler tail` streams logs from the CLI.

### Custom domain

Open **Workers & Pages → outage-wire → Settings → Domains & Routes → Add → Custom domain**, enter the domain, and follow the prompts. The domain’s DNS must be on Cloudflare.

### Local development

```bash
npm install
npm test
npx wrangler dev --test-scheduled
# in another terminal:
curl http://localhost:8787/api/headlines
curl "http://localhost:8787/__scheduled?cron=0+14+*+*+*"
```

Local dev uses a simulated KV namespace, so no login is needed. The scheduled handler still gates on the current America/New_York hour, so `__scheduled` only writes when that hour is 9, 12, 17, or 21.

Refresh the seed/fallback file:

```bash
python3 scripts/fetch_headlines.py    # writes public/data/headlines.json
```

## Schedule details

Cloudflare cron is **UTC**. Eastern Time is UTC−5 in winter (EST) and UTC−4 in summer (EDT), so the trigger fires at minute 0 of UTC hours `1, 2, 13, 14, 16, 17, 21, 22`. The scheduled handler checks the `America/New_York` hour with `Intl.DateTimeFormat` and only refreshes when it is `9`, `12`, `17`, or `21`. This is one cron trigger; the free plan allows 5 per Worker.

## Free-tier limits

| Limit | Free plan | This project |
|---|---|---|
| Worker requests | 100,000 per day | Page views + `/api/headlines` (static asset requests are free and unlimited) |
| KV writes | 1,000 per day | About 4 scheduled writes a day, plus one if KV is empty on first request |
| KV reads | 100,000 per day | One per `/api/headlines` request |
| Cron triggers | 5 per Worker | 1 |
| CPU time | 10 ms per invocation | Regex RSS parse, kept light; time waiting on Google News is not CPU time |

## JSON shape

```json
{
  "updated_at": "2026-12-11T14:00:00Z",
  "items": [
    {
      "title": "Headline",
      "source": "Reuters",
      "url": "https://...",
      "published": "2026-12-11T13:00:00Z",
      "category": "Power",
      "major": false
    }
  ]
}
```

Sources are public Google News RSS searches for `outage`, `service outage OR down`, `power outage`, and `internet outage OR AWS outage OR Azure outage`.

## License

Use and modify freely for your own site.
