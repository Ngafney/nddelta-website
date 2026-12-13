# Delta Prep on Vercel + Supabase (nddelta.com/prep), $0

Delta Prep runs as one Python serverless function inside the existing club website project on Vercel. Data lives in a
the club's existing Supabase Postgres (its own `prep` schema, free tier). Static files (HTML, JS, CSS) come straight from Vercel's CDN, so only `/prep/api/*`,
`/prep/privacy`, `/prep/terms` and `/prep/healthz` invoke the function.

```
browser -> nddelta.com/prep            -> CDN: public/prep/index.html          (no function)
        -> nddelta.com/prep/static/*   -> CDN: public/prep/static/*            (no function)
        -> nddelta.com/prep/api/*      -> rewrite -> /api/prep?__path=api/*  -> api/prep.py (FastAPI)
                                                                              -> Supabase pooler :6543 (Postgres)
```

Source of truth stays in the Exchange repo (`services/webui/app/prep`). `prep-deploy/sync_to_site.py` copies it into the
website repo; the function lives in `prep_fn/delta_prep/` there. Never edit the copy by hand.

## One-time setup (George)

1. **Supabase: no new project is needed.** Use the club's existing Supabase project (the one predictnd.com uses). Delta
   Prep creates and uses only its own Postgres schema named `prep` (tables `prep.users`, `prep.progress`, ...). It never reads,
   alters or drops anything outside that schema, so predictnd.com's tables are untouched. (Every table in the SQL is
   written as `prep.<table>`, so it does not depend on `search_path`, which a transaction-mode pooler cannot keep.)
2. In that project: Connect, **Transaction pooler**: copy the URI. It looks like
   `postgresql://postgres.<ref>:<password>@aws-0-us-east-1.pooler.supabase.com:6543/postgres`. This is the value of
   `PREP_DATABASE_URL`. Use the pooler (port 6543), not the direct 5432 host: serverless instances open many short connections.
3. Create the `prep` schema and tables once (optional, the app also creates them on its first request; the script creates the schema if missing):
   ```
   cd services/webui
   pip install "psycopg[binary]"
   python app/prep/tools/init_pg.py "<the URI>"
   ```
   It prints `ok, schema prep, tables: codes, oa_attempts, ...`. If it fails, the URI or password is wrong.
4. **Vercel** project for nddelta.com, Settings, Environment Variables (Production, and Preview if you want to test the branch):

| Variable | Value |
|---|---|
| `PREP_SECRET` | long random string (`python -c "import secrets;print(secrets.token_urlsafe(48))"`). The app refuses to start with a missing, short or known-weak value. Changing it logs everyone out. |
| `PREP_DATABASE_URL` | the Transaction pooler URI of the existing Supabase project (step 2); no new project |
| `PREP_GOOGLE_CLIENT_ID` | `<id>.apps.googleusercontent.com` (primary sign-in) |
| `PREP_EMAIL_DOMAINS` | `nd.edu` (default) |
| `PREP_ADMIN_TOKEN` | long random string; enables `/prep/api/admin/whoami` |
| `PREP_CONTACT_EMAIL` | shown on the privacy and terms pages (default `ggardey@nd.edu`) |
| `PREP_TRUST_PROXY` | `1` (the function entry already defaults to this on Vercel) |
| `PREP_CLIENT_IP_HEADER` | `x-real-ip` (default in the entry; see "Client IP" below) |
| `PREP_TRUSTED_HOPS` | `1`. Only used when `PREP_CLIENT_IP_HEADER` is empty: then the rightmost `x-forwarded-for` entry is used. |
| `PREP_SMTP_HOST` `PREP_SMTP_PORT` `PREP_SMTP_USER` `PREP_SMTP_PASS` `PREP_SMTP_FROM` | optional. Without them, email/password signup answers "use Google" and Google sign-in is the only way in. With Gmail (`smtp.gmail.com`, 587, app password) it works but adds about 1 to 3 seconds to the signup request. |

   Do not set `PREP_DEV`, `PREP_DB` or `PREP_SECURE_COOKIES` on Vercel. Cookies are always `Secure; HttpOnly; SameSite=Lax`.
   Never commit these values.
5. **Google Cloud Console**, your OAuth client (Web), Authorized JavaScript origins: add `https://nddelta.com` (and
   `https://www.nddelta.com` if used). No redirect URI is needed.

## Ship it (Nathan merges)

The `prep-function` branch of `Ngafney/nddelta-website` contains everything. Vercel builds a **Preview** for the branch
automatically when it is pushed. Check the preview first (it needs the env vars above set for the Preview environment),
then merge to `main`; Vercel deploys production.

Checks after deploy (replace the host for a preview):
- `https://nddelta.com/prep/healthz` prints `ok` (this also proves the database is reachable).
- `curl -H "X-Admin-Token: <PREP_ADMIN_TOKEN>" https://nddelta.com/prep/api/admin/whoami`: `backend` is `postgres`,
  `client_ip` is your own public address, `path` starts with `/prep/`.
- Sign in with Google, solve one problem, play a short arithmetic game, open Leaderboard.

If the Vercel build log says it detected a Python framework (FastAPI) instead of Create React App, the new root
`requirements.txt` confused auto detection: in Project Settings, General, set Framework Preset to **Create React App**
(or add `"framework": "create-react-app"` to `vercel.json`).

## Updating Prep later

In the Exchange repo, after changing `app/prep`:
```
python services/webui/prep-deploy/sync_to_site.py --site <path to nddelta-website checkout>
cd <that checkout>; git add -A; git commit -m "Update Delta Prep"; git push
```
Content changes (`data/*.json`) ship the same way. `POST /prep/api/admin/reload` is meaningless on serverless (it would only
reload one warm instance): redeploy instead.

## Keep Supabase awake

Free Supabase projects pause after 7 days without activity (predictnd.com traffic already keeps the shared project awake, this is a backstop). `vercel.json` has a cron that calls `/prep/healthz` every 3 days
(Hobby allows one run per day at most), and healthz runs a database query, so the project stays active while the site
is deployed. If it ever pauses anyway, open the Supabase dashboard and click Restore; no data is lost within the
90 day window.

## How it behaves

- Cold start (first request after idle, a few seconds of quiet): about 1 to 2 seconds for Python, imports and the first
  Postgres connection. The page itself is static and loads immediately; only the first API call waits. Warm requests
  take about 50 to 150 ms (each database statement is one round trip to Supabase, same region).
- Rate limits, open arithmetic runs, assessment timers and attempts, double submit windows and verification-code try
  counters are all rows in Postgres updated by single SQL statements, so every instance sees the same state. Sessions are
  signed cookies, no server session storage. Per-process memory only holds the static question bank.
- Limits (free tiers): Supabase 500 MB database shared with predictnd.com; Vercel Hobby 100 GB bandwidth, 1M function calls a month,
  10 s default function time (set to 30 s here). Plenty for a club.
- Client IP: Vercel overwrites `x-real-ip` and `x-forwarded-for` with the address it saw, so client-supplied values never
  reach the app. The app reads `x-real-ip`. Rate limits by IP share a bucket per campus NAT address, as before.
- Not covered: Hobby plans are for non-commercial use, which fits a student club.

## Local test (Vercel style)

```
set PREP_SECRET=<anything 16+ chars>
set PREP_DATABASE_URL=postgresql://...      (or leave unset to use SQLite)
python prep-deploy/vercel_sim.py             (serves the function behind a rewrite proxy at http://127.0.0.1:8195/prep/)
```
Tests: `python -m pytest app/prep/tests -q` (SQLite) and with `PREP_TEST_PG_URL=postgresql://user@host:port/db` set to run
the same suite on a real Postgres (the `prep` tables of that database are emptied on each test: use a scratch database, never the production project).
