# Outage Wire

A small, dark, static site that lists the latest outage headlines — power, internet, cloud, and service disruptions. It has no build step and is meant to be hosted on **Cloudflare Pages** (free plan).

Headlines refresh four times a day at **9:00 AM, 12:00 PM, 5:00 PM, and 9:00 PM America/New_York**. A scheduled GitHub Actions workflow pulls public Google News RSS feeds, dedupes stories, keeps the newest ~30 from the last 48 hours, and commits `data/headlines.json` if anything changed. Cloudflare Pages then redeploys automatically from that commit. The page reads the JSON file and renders a simple card list.

## What’s in the repo

```
index.html
css/style.css
js/app.js
data/headlines.json          # generated; do not edit by hand
scripts/fetch_headlines.py   # standard library only
.github/workflows/update-headlines.yml
_headers                     # Cloudflare Pages cache rules
.nojekyll                    # harmless leftover; safe to keep
```

Open `index.html` through any static server (Cloudflare Pages, or `python3 -m http.server`) — fetching the JSON file will not work from a `file://` URL.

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

## Host on Cloudflare Pages

1. In the [Cloudflare dashboard](https://dash.cloudflare.com/), go to **Workers & Pages** → **Create** → **Pages** → **Connect to Git**.
2. Authorize Cloudflare and select the GitHub repository you pushed or imported.
3. Configure the build:
   - **Framework preset:** None
   - **Build command:** leave empty
   - **Output directory:** `/`
4. Save and deploy. Cloudflare will publish the site at a `*.pages.dev` URL and redeploy whenever `main` changes.

The `_headers` file tells Cloudflare not to cache `data/headlines.json` (`Cache-Control: no-cache`) and to cache CSS and JS only briefly (5 minutes). `.nojekyll` is unused on Cloudflare and can stay.

GitHub Actions still does the fetching. Each scheduled (or manual) workflow run that commits an updated `data/headlines.json` triggers an automatic Pages redeploy, so the live site picks up the new headlines without a build step.

### Custom domain

In the Pages project, open **Custom domains** → **Set up a custom domain**, enter your domain, and follow the DNS instructions. If the domain is already on Cloudflare, you can use an orange-clouded CNAME or an apex record as the dashboard suggests. If it is registered elsewhere, add the CNAME (or ALIAS/ANAME at the apex) that Cloudflare shows, then wait for the certificate to issue.

### Builds and the free plan

The Cloudflare Pages free plan allows **500 builds per month**. This site refreshes at most four times a day, which is about **120 builds a month**, plus any manual workflow runs or other commits. That stays well within the free allowance. The workflow only commits (and therefore only triggers a deploy) when the headline file actually changed.

### Optional: Cloudflare Workers Cron

A Cloudflare Worker with a cron trigger could fetch the feeds instead, but you would still need somewhere to store the JSON (for example KV or R2) and the front end would have to read it from there. This repo keeps **GitHub Actions** as the fetcher so the committed `data/headlines.json` stays the source of truth and Pages can deploy from git.

## Refresh headlines

The workflow `Update headlines` runs on a schedule and can also be started by hand.

### Run it manually

1. Open the repo on GitHub → **Actions**.
2. Select **Update headlines**.
3. Click **Run workflow**, then **Run workflow** again to confirm.
4. The job runs `python3 scripts/fetch_headlines.py` and commits `data/headlines.json` if it changed.

A manual run always proceeds, even if it is not one of the four scheduled times.

To run the same script locally:

```bash
python3 scripts/fetch_headlines.py
```

It writes `data/headlines.json` with this shape:

```json
{
  "updated_at": "2026-11-26T14:00:00Z",
  "items": [
    {
      "title": "Headline",
      "source": "Reuters",
      "url": "https://...",
      "published": "2026-11-26T13:00:00Z"
    }
  ]
}
```

Sources are public Google News RSS search queries for `outage`, `service outage OR down`, `power outage`, and `internet outage OR AWS outage OR Azure outage`.

### Change the refresh times

GitHub scheduled workflows use **UTC** cron, and Eastern Time switches between EST (UTC−5) and EDT (UTC−4). This repo fires once at minute 0 of UTC hours `1, 2, 13, 14, 16, 17, 21, 22`, then only continues when the local hour in `America/New_York` is `09`, `12`, `17`, or `21` (9:00 AM, 12:00 PM, 5:00 PM, and 9:00 PM).

To pick different hours, edit `.github/workflows/update-headlines.yml`:

1. Change the `cron` expression so it includes the UTC hours that can land on each target local hour in both standard and daylight time.
2. Change the `09|12|17|21` check in the **Check Eastern Time hour** step to the 24-hour local hours you want.
3. Update the slot list in `js/app.js` (`SLOTS`), plus the header/footer copy in `index.html` and this README, so the page still describes the schedule accurately.

`workflow_dispatch` is left as-is so you can always trigger a refresh from the Actions tab.

## License

Use and modify freely for your own site.
