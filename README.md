# Outage Wire

A small, dark, static site that lists the latest outage headlines — power, internet, cloud, and service disruptions. It is built to run on GitHub Pages with no build step.

Headlines refresh once a day at **2:00 PM America/New_York**. A scheduled GitHub Actions workflow pulls public Google News RSS feeds, dedupes stories, keeps the newest ~30 from the last 48 hours, and commits `data/headlines.json` if anything changed. The page reads that file and renders a simple card list.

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

Open `index.html` through any static server (GitHub Pages, or `python3 -m http.server`) — fetching the JSON file will not work from a `file://` URL.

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

## Enable GitHub Pages

1. Open the repo on GitHub → **Settings** → **Pages**.
2. Under **Build and deployment**, set **Source** to **Deploy from a branch**.
3. Set the branch to **main** and the folder to **/ (root)**.
4. Save. The site will be at `https://YOUR_USER.github.io/outage-headlines/` (or at a custom domain if you add one).

The `.nojekyll` file tells Pages not to run Jekyll, so everything under `data/` and files that start with an underscore are served as-is.

## Refresh headlines

The workflow `Update headlines` runs on a schedule and can also be started by hand.

### Run it manually

1. Open the repo on GitHub → **Actions**.
2. Select **Update headlines**.
3. Click **Run workflow**, then **Run workflow** again to confirm.
4. The job runs `python3 scripts/fetch_headlines.py` and commits `data/headlines.json` if it changed.

A manual run always proceeds, even if it is not 2:00 PM ET.

To run the same script locally:

```bash
python3 scripts/fetch_headlines.py
```

It writes `data/headlines.json` with this shape:

```json
{
  "updated_at": "2026-11-26T00:00:00Z",
  "items": [
    {
      "title": "Headline",
      "source": "Reuters",
      "url": "https://...",
      "published": "2026-11-25T18:00:00Z"
    }
  ]
}
```

Sources are public Google News RSS search queries for `outage`, `service outage OR down`, `power outage`, and `internet outage OR AWS outage OR Azure outage`.

### Change the refresh time

GitHub scheduled workflows use **UTC** cron, and Eastern Time switches between EST (UTC−5) and EDT (UTC−4). This repo fires at both 18:00 and 19:00 UTC, then only continues when the local hour in `America/New_York` is `14` (2:00 PM).

To pick a different hour, edit `.github/workflows/update-headlines.yml`:

1. Change the two `cron` expressions to the UTC times that can land on your target local hour in standard and daylight time.
2. Change the `"14"` check in the **Check Eastern Time hour** step to the 24-hour local hour you want (for example `"09"` for 9:00 AM ET).
3. Update the copy in `index.html` and this README so the page still describes the schedule accurately.

`workflow_dispatch` is left as-is so you can always trigger a refresh from the Actions tab.

## License

Use and modify freely for your own site.
