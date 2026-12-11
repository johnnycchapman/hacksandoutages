# Outage Wire

A small, dark, static site that lists the latest outage headlines — power, internet, cloud, and service disruptions. It has no build step and is hosted on **GitHub Pages**.

Live site: **https://johnnycchapman.github.io/hacksandoutages/**

Headlines refresh four times a day at **9:00 AM, 12:00 PM, 5:00 PM, and 9:00 PM America/New_York**. A scheduled GitHub Actions workflow pulls public Google News RSS feeds, dedupes stories, keeps the newest ~30 from the last 48 hours, and commits `data/headlines.json` if anything changed. GitHub Pages republishes from `main` after each commit. The page reads that file and renders a simple card list.

## What’s in the repo

```
index.html
css/style.css
js/app.js
data/headlines.json          # generated; do not edit by hand
scripts/fetch_headlines.py   # standard library only
.github/workflows/update-headlines.yml
.nojekyll
```

All site paths are relative (`css/style.css`, `js/app.js`, `data/headlines.json`), so the site works at the project subpath `https://johnnycchapman.github.io/hacksandoutages/` and at a custom domain.

Open `index.html` through a static server (GitHub Pages, or `python3 -m http.server`). Fetching the JSON file will not work from a `file://` URL.

## GitHub Pages

Pages is already enabled for this repository: deploy from branch **main**, folder **/ (root)**.

To view the site, open https://johnnycchapman.github.io/hacksandoutages/

If you ever need to turn Pages back on:

1. Open the repo on GitHub → **Settings** → **Pages**.
2. Under **Build and deployment**, set **Source** to **Deploy from a branch**.
3. Set the branch to **main** and the folder to **/ (root)**, then save.

`.nojekyll` tells Pages not to run Jekyll.

## Refresh headlines

The workflow **Update headlines** runs on a schedule and can also be started by hand.

GitHub scheduled workflows use **UTC** cron, and Eastern Time switches between EST (UTC−5) and EDT (UTC−4). The workflow fires at minute 0 of UTC hours `1, 2, 13, 14, 16, 17, 21, 22`, then only continues when the local hour in `America/New_York` is `09`, `12`, `17`, or `21` (9:00 AM, 12:00 PM, 5:00 PM, and 9:00 PM).

### Run it manually

1. Open the repo on GitHub → **Actions**.
2. Select **Update headlines**.
3. Click **Run workflow**, then **Run workflow** again to confirm.
4. The job runs `python3 scripts/fetch_headlines.py` and commits `data/headlines.json` if it changed.

A manual run always proceeds, even if it is not one of the four scheduled times.

Scheduled workflows need the workflow file to be in the repository. Pushing `.github/workflows/*.yml` requires a GitHub token with the **workflow** scope, in addition to `repo`.

To run the same script locally:

```bash
python3 scripts/fetch_headlines.py
```

It writes `data/headlines.json` with this shape:

```json
{
  "updated_at": "2026-12-11T14:00:00Z",
  "items": [
    {
      "title": "Headline",
      "source": "Reuters",
      "url": "https://...",
      "published": "2026-12-11T13:00:00Z"
    }
  ]
}
```

Sources are public Google News RSS search queries for `outage`, `service outage OR down`, `power outage`, and `internet outage OR AWS outage OR Azure outage`.

### Change the refresh times

1. Edit the `cron` expression in `.github/workflows/update-headlines.yml` so it includes the UTC hours that can land on each target local hour in both standard and daylight time.
2. Change the `09|12|17|21` check in the **Check Eastern Time hour** step to the 24-hour local hours you want.
3. Update the slot list in `js/app.js` (`SLOTS`), plus the header and footer copy in `index.html` and this README.

`workflow_dispatch` is left as-is so you can always trigger a refresh from the Actions tab.

## License

Use and modify freely for your own site.
