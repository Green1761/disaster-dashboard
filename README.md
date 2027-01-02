# State of Disaster — Disaster Intelligence Dashboard

[![On GitHub's Eye View](https://img.shields.io/badge/on-GitHub's_Eye_View-39d0ff)](https://johnnythetank.github.io/githubs-eye-view/#layers=us-disaster-declarations)

A self-hosted dashboard that pulls disaster data from public sources every 10 minutes and
shows it in State of Disaster brand colors, with CSV, PNG and Markdown exports.

It is a plain website plus one update script. It runs free on GitHub: GitHub Pages serves
the site, and a scheduled GitHub Action runs `scripts/fetch.mjs` and saves fresh data.

## What it tracks

| Tab | What you get | Where it comes from |
|---|---|---|
| Declarations | Every federal declaration since 1953, denials and appeals, approval rate by year and administration, days from request to decision, incident and state breakdowns, Federal Register notices, PDA reports, news on pending requests | OpenFEMA, Federal Register, FEMA, Google News |
| Legislation | Federal bills, state bills in all 50 states, local ordinances, legislative news | Congress.gov, LegiScan, Legistar, Google News |
| Funding | Open and forecast NOFOs for mitigation, emergency management and homeland security grants, deadlines, Federal Register funding notices, program news | Grants.gov, Federal Register, Google News |
| News | Rolling 14 days of disaster news, daily volume, most active outlets | Google News, GDELT, publisher feeds |
| Media requests | Public journalist requests filtered for disaster topics | Mastodon, Bluesky, Google News |
| Tech | Product launches, contracts and pilots in disaster technology | Google News |
| Publications | Trade press, associations, GAO, FEMA releases | Publisher feeds and site searches |
| Research | New articles from 13 disaster journals, new dissertations, topic alerts | Crossref, OpenAlex |
| Books | New and upcoming disaster books | Google Books |
| Hazards | Active weather alerts, earthquakes, large wildfires, tropical systems, global alerts | NWS, USGS, NIFC, NHC, GDACS |
| Overview | Headline numbers, computed story leads, watchlist, a combined wire, one-click daily brief | all of the above |
| Notebook | Items you pin, with notes, exportable with citations | your browser |
| Sources | Health of every data source, with the reason when one fails | the update script |

## Set it up (about 20 minutes, no coding)

1. **Create a GitHub account** at github.com (free).
2. **Create a repository.** Click **+ → New repository**. Name it `disaster-dashboard`, choose **Public**, click **Create repository**.
   Public is what makes the hosting and the scheduled updates free.
3. **Upload the files.** Unzip the download. On the new repository page click **uploading an existing file**,
   drag in everything from the unzipped folder (`index.html`, `assets`, `config`, `data`, `scripts`, `README.md`, `.nojekyll`), then **Commit changes**.
4. **Add the update schedule.** Hidden folders often get skipped by drag and drop, so add this one by hand:
   **Add file → Create new file**, type the name `.github/workflows/update.yml`, paste in the full contents of
   `workflow-update.yml.txt`, and commit.
5. **Let the updater save data.** **Settings → Actions → General → Workflow permissions → Read and write permissions → Save.**
6. **Add your free keys.** **Settings → Secrets and variables → Actions → New repository secret.**

   | Secret name | Needed for | Get it at |
   |---|---|---|
   | `CONGRESS_API_KEY` | Federal bills | api.congress.gov/sign-up |
   | `LEGISCAN_API_KEY` | State bills | legiscan.com/legiscan (free public tier) |
   | `GOOGLE_BOOKS_API_KEY` | optional, steadier book results | console.cloud.google.com → Books API |
   | `OPENALEX_API_KEY` | optional, more dissertations | openalex.org |
   | `BSKY_HANDLE`, `BSKY_APP_PASSWORD` | optional, Bluesky journalist requests | bsky.app → Settings → App passwords |

   Everything else needs no key.
7. **Put your email in the config.** Open `config/sources.json`, click the pencil, replace `CHANGE-ME@example.com`.
   Crossref and the National Weather Service ask automated users to identify themselves.
8. **Turn on the website.** **Settings → Pages → Build and deployment → Deploy from a branch → `main` / `/ (root)` → Save.**
   After a minute your dashboard is at `https://YOUR-USERNAME.github.io/disaster-dashboard/`.
9. **Run the first update.** **Actions → Update dashboard data → Run workflow.** The first run takes two to three minutes.
   The "SAMPLE DATA" banner disappears once it finishes.
10. **Optional: your own address.** In **Settings → Pages → Custom domain** enter something like `data.stateofdisaster.com`
    and add the CNAME record GitHub shows you at your domain registrar.

## How fresh is it

- **Hazards (weather alerts, earthquakes):** the page asks NWS and USGS directly every 2 minutes while it is open.
- **News and hazards:** every scheduled run, set to every 10 minutes. GitHub often starts scheduled runs 5 to 20 minutes late.
- **Media requests** every 20 minutes; **tech, publications, declarations** every 30; **legislation, funding** hourly;
  **research** every 3 hours; **books** twice a day. Change these in the `SOURCES` table near the bottom of `scripts/fetch.mjs`.
- The open page checks for new data every minute and redraws itself.

## Change what it tracks

Everything is in `config/sources.json`: search phrases, feeds, journals (by ISSN), book topics, grant keywords,
Legistar cities and counties, hashtags. Edit it on GitHub and commit; the next run uses it.

Brand colors and fonts are in `assets/theme.css`. Replace `assets/logo.jpg` to change the logo.

## Know the limits

- **This was built without live access to the data sources.** The parsing was tested against simulated responses, not the
  real services. Expect a few sources to need a tweak on the first run. The **Sources** tab names each failure and its reason.
- **Pending declaration requests are not published as data.** FEMA publishes declarations and denials. Requests still
  awaiting a decision appear only through the news search on the Declarations tab.
- **Request packages are not public in full.** Governors' letters are released unevenly. The dashboard links FEMA's
  Preliminary Damage Assessment reports, which carry the damage figures and the decision for approved and denied requests.
- **A denial can be reversed on appeal,** so approval rates for recent years can shift.
- **Media requests cover public posts only.** HARO, Qwoted and similar services send requests by email and are not included.
- **Local legislation is partial.** There is no national feed of city and county ordinances. Coverage is the Legistar
  jurisdictions you list plus news search.
- **Google News and GDELT are search results,** so the news lists include some off-topic items.
- **Story leads are computed sentences.** Check them against the linked source before publishing.
- GitHub pauses scheduled runs in a repository with no activity for 60 days. If updates stop, open **Actions** and re-enable the workflow.

## Run it on your own computer (optional)

Requires Node.js 20 or newer. No packages to install.

```
node scripts/fetch.mjs --force      # fetch everything now
node scripts/fetch.mjs news media   # fetch only some sources
python3 -m http.server 8000         # then open http://localhost:8000
node scripts/make-sample.mjs        # restore the sample data
```
