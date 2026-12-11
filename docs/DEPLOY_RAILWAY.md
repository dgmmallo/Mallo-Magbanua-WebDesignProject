# Deploying OJT Manager on Railway

Result: the same app as on your laptop (advisor + students, charts, uploads, CSV export, audit log) at a public
`https://….up.railway.app` address.

## 1. What you need in the project (already included)
`requirements.txt` (gunicorn, whitenoise, cryptography) · `railway.json` + `railway-start.sh` (start command) ·
`.python-version` · production-aware `backend/config/settings.py`. Commit and push them to GitHub.

## 2. Create the services (Railway dashboard)
1. **New Project → Deploy from GitHub repo** → choose your repo. This is the **web service**.
2. In the same project: **+ New → Database → MySQL**. Keep its default name `MySQL`.
3. Open the **web service → Settings → Networking → Generate Domain**.
4. Open the web service → **Variables** and add everything in the table below.
5. **Volume (for uploaded PDFs):** web service → right-click / **+ Add → Volume**, mount path `/data`.
   Without a volume, uploaded PDFs disappear on every redeploy.

## 3. Variables for the web service
| Variable | Value |
|---|---|
| `DJANGO_SECRET_KEY` | a long random string (run `python -c "from django.core.management.utils import get_random_secret_key as g; print(g())"` locally) |
| `DJANGO_DEBUG` | `False` |
| `DB_ENGINE` | `mysql` |
| `MYSQLHOST` | `${{MySQL.MYSQLHOST}}` |
| `MYSQLPORT` | `${{MySQL.MYSQLPORT}}` |
| `MYSQLUSER` | `${{MySQL.MYSQLUSER}}` |
| `MYSQLPASSWORD` | `${{MySQL.MYSQLPASSWORD}}` |
| `MYSQLDATABASE` | `${{MySQL.MYSQLDATABASE}}` |
| `TRUST_PROXY_HEADERS` | `True` |
| `MEDIA_ROOT` | `/data/media` |
| `LOAD_DEMO_DATA` | `true` (first deploy only — see step 5) |
| `DJANGO_SUPERUSER_USERNAME` | your admin username |
| `DJANGO_SUPERUSER_EMAIL` | your email |
| `DJANGO_SUPERUSER_PASSWORD` | a strong password |

(The `${{MySQL.…}}` values are Railway "reference variables". If your database service has a different name, use that name.)
You do **not** need `DJANGO_ALLOWED_HOSTS`: Railway's public domain is trusted automatically.

## 4. Deploy
Save the variables → Railway redeploys. The start script runs migrations, collects static files, loads the demo
data (if `LOAD_DEMO_DATA=true`), creates the admin, and starts gunicorn. Watch **Deployments → View logs**.

## 5. After the first successful deploy
1. **Delete the `LOAD_DEMO_DATA` variable** (loading it again resets the demo users and placements).
2. Delete `DJANGO_SUPERUSER_PASSWORD` too, if you like.
3. **Change the demo passwords.** `advisor1` / `Advisor#2026` etc. are printed in your README; on a public site anyone
   can log in with them. Admin (`/admin/`) → **Users** → pick the user → change password, or deactivate the demo users.
4. New students who register have **no placement** yet. Log in as an advisor: they appear under **Unassigned students**
   on the dashboard. Click **Assign to me**, choose the company and dates, and they join that advisor's trainee list.

## 6. Updating the site
`git add . && git commit -m "…" && git push` — Railway redeploys automatically.

## 7. Troubleshooting
| Symptom | Cause / fix |
|---|---|
| Build fails on Python version | `.python-version` says 3.12; make sure it's committed |
| `DisallowedHost` / "Invalid HTTP_HOST" | You opened a domain Railway hasn't been told about. Generate a domain in Networking, or add custom domains to `DJANGO_ALLOWED_HOSTS` |
| Login/Forms give **403 CSRF verification failed** | `TRUST_PROXY_HEADERS=True` missing, or custom domain not listed in `CSRF_TRUSTED_ORIGINS` (`https://yourdomain`) |
| "Too many redirects" | `TRUST_PROXY_HEADERS=True` missing |
| Page shows but no styling | Check the logs show `collectstatic` ran; confirm `whitenoise` is in `requirements.txt` |
| `Can't connect to MySQL` / `Unknown database` | Variables not referenced, or the MySQL service is still starting; redeploy once. Names must match the database service |
| Error mentioning `cryptography` / `caching_sha2_password` | `cryptography` missing from `requirements.txt` |
| Uploaded PDFs vanish after a deploy | No volume, or `MEDIA_ROOT` doesn't point inside the volume mount (`/data/media`) |
| Can't log in as `advisor1` | Demo data never loaded: set `LOAD_DEMO_DATA=true`, redeploy once, then remove it |
| Student not visible to advisor | No placement yet — create one in `/admin/` |

## 8. Security notes for a public site
- Keep `DJANGO_DEBUG=False`; never put secrets in git.
- Behind Railway's proxy the app trusts `X-Forwarded-*` headers (`TRUST_PROXY_HEADERS=True`). Only enable this on a platform that sets them, and treat the per-IP part of the login rate limit as best-effort.
- Back up the MySQL volume (Railway does not back it up for you by default).
