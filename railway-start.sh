#!/bin/sh
# Start script used by Railway (see railway.json). Safe to run on every deploy.
set -e
cd backend
python manage.py migrate --noinput
python manage.py collectstatic --noinput

# One-time demo data: set LOAD_DEMO_DATA=true for ONE deploy, then remove it (it resets the demo accounts).
if [ "$LOAD_DEMO_DATA" = "true" ]; then
  python manage.py loaddata ../database_seed.json
fi

# Creates the admin account from DJANGO_SUPERUSER_* variables; harmless if it already exists.
if [ -n "$DJANGO_SUPERUSER_USERNAME" ]; then
  python manage.py createsuperuser --noinput || true
fi

exec gunicorn config.wsgi --bind 0.0.0.0:${PORT:-8000} --workers 2 --forwarded-allow-ips '*'
