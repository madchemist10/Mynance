# Mynance

**Mynance** (short for "My Finances") is for the person who says:

> "I want a tool to see my finances, with my data, running on my hardware."

It's a self-hosted personal finance tracker that runs in one Docker container and keeps
**all of your data as plain CSV and JSON files** in a folder on your machine. Nothing goes
to a cloud service. You can read the files, edit them in a spreadsheet, track them in git,
and back them up by copying the folder.

- **Dashboard**: net worth, investments, cash, credit cards owed, months of operating cash,
  end-of-year net worth estimate, salary multiple, net worth roadmap (history + projection),
  income vs expenses, cash / investments / home equity split, monthly expense average with
  categories you can switch off, account balances, and daily/monthly averages.
- **Expenses**: date, amount, vendor, payment method, category, subcategory, notes. Typing a
  known vendor fills in its usual category and payment method.
- **Account activity**: deposits, transfers, contributions, credit card payments and interest. Credit-card payments identify the specific card being paid. The Activity page shows both the estimated balance through today and a projected balance that includes future-dated account activity, credit-card purchases/refunds and payments targeted to each card.
- **Balances**: record every account's balance for a day on one screen. Missing daily entries are automatically carried forward for non-archived accounts; manually entered daily values take precedence. Credit-card balances are recalculated from card purchases and payments. Investment accounts
  also record the total contributed.
- **Income**: paychecks with gross, bonus, federal/state/FICA taxes, 401(k)/Roth/HSA, medical,
  dental, vision and net. Each new paycheck is pre-filled from the previous one. Salary history
  shows raise percentages.
- **Budget**: an annual plan of fixed and variable lines (fixed lines can fall in specific
  months), a month-by-month breakdown, budget vs actual with burn-down and pace, and a
  next-year projection from one year of history with a % adjustment (global or per category).
- **Metrics**: expenses by month/year broken down by category, account, subcategory or vendor;
  income vs expenses; percent of income saved; contributions vs value; monthly % gain;
  annualized return; retirement and investment shares; net worth over time; allocation pies.
- **Projections**: net worth and investment projections (low/expected/high), plus a retirement
  burn-down that shows how long your money lasts after you retire.
- **Settings**: accounts, payment methods, expense categories and subcategories, activity
  categories, currency, backup & restore, and **import from a spreadsheet** (Google Sheets,
  Excel, CSV).

It works on desktop (sidebar) and phones (bottom tab bar, quick-add button, full-screen
forms), and has light and dark themes.

---

## Quick start (Docker)

```bash
git clone <this repo> mynance && cd mynance
docker compose up -d --build
# open http://localhost:8080
```

Your data is written to `./data` next to `docker-compose.yml`. On first start, Mynance creates
a default set of categories. Add your accounts under **Settings → Accounts**; the dashboard has
a checklist for the rest.

**Want to look around first?** Load a fictional demo data set into an empty install:

```bash
docker compose exec -u node mynance node scripts/demo-data.js /data
```

(It refuses to overwrite existing data unless you add `--force`.)

### Bringing in your existing spreadsheet

If your history lives in a Google Sheet, even one too big to open in the browser any more:

1. **Get the file out.** Go to [drive.google.com](https://drive.google.com), right-click the
   spreadsheet, and choose **Download**. Drive converts it to an Excel `.xlsx` with every tab,
   without opening the sheet. If Drive can't convert it, use
   `https://docs.google.com/spreadsheets/d/<SHEET_ID>/export?format=xlsx` (the ID is the long
   code in the sheet's URL). For a single tab as CSV, use `?format=csv&gid=<TAB_ID>` (the first
   tab is `gid=0`). As a last resort, Google Takeout exports Sheets as `.xlsx` too.
2. **Import it.** In Mynance, go to **Settings → Import** and choose the file (`.xlsx`, `.csv`
   or `.tsv`). Mynance then:
   - reads every tab and guesses what each one holds: expenses, account activity, balances
     (one row per account, or one column per account as in a "Net Worth" tab), paychecks, or
     salary history;
   - matches columns by header name ("Merchant", "Paid With", "Gross Pay", "OASDI", …) and
     finds the header row even under a title line;
   - reads dates like `1/5/2024`, `Jan 5, 2024` and `5-Jan-24`, real spreadsheet dates, and
     amounts like `$1,234.56`, `(12.50)` and `1.234,56`. Bank exports that show spending as
     negative numbers are flipped automatically;
   - lists accounts, payment methods and categories you don't have yet. You choose to create
     each one (account types are guessed from names like "Visa" or "Roth IRA") or point it
     at one you already have, e.g. "Car" → "Vehicle".
3. **Check, then import.** *Check first* shows exactly what will be added. A backup is saved
   before anything is written. If any row is invalid, nothing is imported. Rows already in
   Mynance (same date, amount and vendor) are skipped, so you can safely import the same
   file again, or a newer copy of it later. Your mapping choices are remembered for next time.

Tested with a 120,000-row workbook: about 3 seconds to read and map, and about 3 seconds to
import.

### Configuration

Set these in `docker-compose.yml` under `environment:`.

| Variable | Default | Purpose |
|---|---|---|
| `PUID` / `PGID` | `1000` | Owner of the files written to the data folder. Match your host user (`id -u`, `id -g`). |
| `TZ` | `UTC` | Timezone for backup file names. |
| `PORT` | `8080` | Port inside the container. |
| `DATA_DIR` | `/data` | Where data lives inside the container (mount a host folder here). |
| `BACKUP_DIR` | `$DATA_DIR/backups` | Where automatic backups go. Point it at a second volume to keep backups elsewhere. |
| `BACKUP_INTERVAL_HOURS` | `24` | How often to take an automatic snapshot (only when something changed). `0` disables. |
| `BACKUP_RETENTION` | `30` | How many backup zips to keep. |
| `MYNANCE_PASSWORD` | _(unset)_ | Turns on HTTP basic auth. |
| `MYNANCE_USERNAME` | `mynance` | Basic-auth username, used when a password is set. |

Mynance has no built-in user accounts. If it can be reached from outside your home network,
set `MYNANCE_PASSWORD` and put it behind HTTPS (e.g. a reverse proxy).

If Docker Hub rate-limits your builds, pull Node from a mirror instead:
`docker compose build --build-arg NODE_IMAGE=mirror.gcr.io/library/node:22-alpine`.

---

## iPhone / GitHub Pages client and two-way sync

The client can be published as a static Progressive Web App (PWA) on GitHub Pages. The Docker
container remains the API and authoritative data store; GitHub Pages never receives your
financial records. The iPhone keeps a local browser cache and queues changes made while the
server is unreachable. Use **Sync** to upload queued changes and then download the latest
server dataset.

### Deploy the client

1. Push this repository to GitHub and enable **Settings → Pages → GitHub Actions**.
2. Add a repository Actions variable named `MYNANCE_API_URL` containing the public HTTPS
   base URL of your Docker server, for example `https://finance.example.com`. Do not use
   `http://` from an iPhone page served over HTTPS; iOS browsers block mixed-content API calls.
3. Add the workflow `.github/workflows/pages.yml` (included in this project) and push to the
   default branch. It builds the Vite client with the repository's Pages path and deploys
   `client/dist`.

### Configure the Docker API

Set `CORS_ORIGINS` in `docker-compose.yml` to the exact Pages origin, for example
`https://YOUR-USER.github.io` (not the repository subpath), then rebuild:

```bash
docker compose up -d --build
```

If the server is reachable from the public internet, put it behind HTTPS and use a strong
`MYNANCE_PASSWORD`. The iPhone client asks for the Basic Auth username/password when first
connecting to a protected server and stores the encoded credential in that browser's local
storage. Do not expose the API directly over plain HTTP.

### Install on iPhone

Open the GitHub Pages URL in Safari, tap **Share → Add to Home Screen**, and launch Mynance
from its Home Screen icon. The app shell and previously loaded assets are cached for offline
launch. Previously synchronized data remains available locally; new entries can be queued
offline and sent later with **Sync**. Keep the app open until a sync completes.

### Sync behavior and conflict handling

- Sync is explicit and bidirectional: queued iPhone changes are applied to Docker first, then
  the server's complete dataset is returned to the iPhone.
- Record IDs are preserved, so retrying an upload is idempotent. Deletions are queued too.
- If both devices edit the same record before syncing, the last change uploaded wins. Sync
  config changes replace that config section on the server; avoid editing the same settings
  section independently on both devices before syncing.
- Local data is cached per browser/device. Clearing Safari website data removes that device's
  unsynchronized queue and local cache, so sync before clearing browser data.
- GitHub Pages is only a static client host. It is not a replacement for the Docker API and
  does not store the financial database.

## Your data

```
data/
  README.md                 explains the files below
  config/
    accounts.json           accounts and their types
    categories.json         expense categories + subcategories, activity categories
    payment-methods.json    payment methods that aren't accounts (e.g. Cash)
    budgets.json            annual budgets keyed by year
    settings.json           preferences, projection and retirement assumptions
  records/
    expenses.csv            date,amount,vendor,payment_method,category,subcategory,notes,id
    account-activity.csv    date,amount,account,target_account,category,notes,id
    balances.csv            date,account,balance,contributed,notes,id
    paychecks.csv           date,employer,gross,bonus,federal_tax,state_tax,...,net,employer_match,notes,id
    salary.csv              date,employer,title,salary,notes,id
  backups/                  automatic zip snapshots
```

Conventions:

- Dates are `YYYY-MM-DD`. Amounts are plain numbers (`1234.50`), with no `$` or commas.
- **Expenses**: positive for a purchase, negative for a refund.
- **Account activity**: positive when money goes *into* the account (a deposit, a
  contribution, a credit card payment), negative when it leaves. For a *Credit Card Payment*,
  `account` is the account the money moves from and `target_account` is the credit card
  whose balance is being reduced. Other activity leaves `target_account` blank.
- **Balances**: one row per account per day. Mynance fills missing dates for every
  non-archived account by carrying forward the previous day's balance and contribution
  total. An explicitly entered balance for a date overrides the generated value.
  Credit-card balances are computed daily from the last manually entered balance anchor,
  plus expenses charged to that card, less payments explicitly targeted to that card.
  Refunds (negative expenses) reduce the amount owed. `contributed` carries forward when
  left blank.
- Records refer to accounts and categories **by name**, so the files stay readable. Rename
  things in **Settings** and every record that uses the name is updated with it.
- Files are written atomically and kept sorted by date. You can edit them while the app is
  running; changes appear the next time the page loads. Rows added by hand can leave `id`
  blank and one will be assigned.

### Backup & restore

- **Automatic**: a zip snapshot every `BACKUP_INTERVAL_HOURS` (skipped if nothing changed),
  keeping the newest `BACKUP_RETENTION`.
- **Manual**: **Settings → Backup & data** has *Download backup (.zip)* and *Save a backup
  now*, plus a CSV download for each record type.
- **Restore**: **Settings → Backup & data → Restore from .zip**. Your current data is backed
  up first. A zip of the whole `data` folder works too.
- Or copy the `data` folder: it holds everything.

---

## How things are calculated

| Metric | Definition |
|---|---|
| Net worth | Cash + brokerage + retirement + home value + other assets − credit cards − mortgage − loans, using each account's latest balance on or before the date. |
| Home equity | Home accounts − mortgage accounts. |
| Investments | Brokerage + retirement accounts (Roth IRA, Traditional IRA, 401(k), Roth 401(k), 403(b), HSA). |
| Income | Paycheck take-home (net) pay + account activity in categories marked *counts as income*. |
| Percent saved | (income + paycheck 401(k)/HSA − expenses) ÷ (income + paycheck 401(k)/HSA). |
| Core spending | All expenses except categories marked *not core* (Tithe, Charity and Vehicle by default). |
| Daily / monthly averages | Totals over the window ÷ days (or days ÷ 30.44). The window starts no earlier than your first record. |
| Months of operating cash | Cash accounts ÷ average monthly spending (all categories). |
| Credit cards owed | Daily balance history starts from the latest manual balance anchor and adds expenses charged to that card, then subtracts payments explicitly targeted to that card. Refunds reduce the balance. Manual entries override the computed balance on their date. Activity's current estimate includes transactions through today; its projected estimate additionally includes future-dated card expenses/refunds and targeted payments. Future transactions do not change today's saved balance until their date arrives. |
| Monthly % gain | (end value − start value − contributions) ÷ (start value + contributions ÷ 2). Contributions come from changes in *contributed*, or from account activity when that isn't recorded. |
| Annualized return | Monthly gains chained together and annualized (time-weighted, so deposits don't count as growth). |
| Salary vs investments | Investments ÷ current salary (or the last 12 months of gross pay when there's no salary entry). |
| Net worth projection | Monthly steps: investments grow at the expected return plus the monthly investment amount; home value appreciates; the mortgage is paid down at its recent pace; cash gets the monthly cash amount. The monthly investment defaults to your average recorded contributions over the last 12 months. |
| End-of-year estimate | The projection at December of this year. |
| Retirement burn-down | Investments grow with contributions until retirement age. After that, each year withdraws spending (inflation-adjusted, minus other income such as Social Security), until the money runs out or the plan ends. |
| Budget pace | Variable lines accrue evenly through the period; fixed lines count in full once their month arrives. |
| Next-year projection | Last 12 months (or a calendar year) per category × (1 + adjustment %). Less than a year of history is scaled up to a full year. |

---

## Development

Requires Node.js 20+.

```bash
npm run setup            # install server + client dependencies
npm run demo-data        # optional: fictional data in ./demo-data
npm run start:demo       # API + built app on :8080 using ./demo-data (run `npm run build` first)

# or, with live reload:
npm run dev:server       # API on :8080 (DATA_DIR defaults to ./data)
npm run dev:client       # Vite on :5173, proxies /api to :8080

npm test                 # server API tests + finance calculation tests
npm run build            # production build of the web app into client/dist
```

Project layout:

```
server/   Express API and file storage (CSV/JSON, atomic writes, backups, xlsx/csv import)
client/   React + Vite web app (Recharts for charts)
  src/lib/       pure finance calculations and import mapping (unit tested)
  src/pages/     one file per screen
shared/   account type definitions used by both
scripts/  demo data generator
```
