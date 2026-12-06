#!/bin/sh
# Runs once, when the database is first made (postgres' /docker-entrypoint-initdb.d): Keycloak's own database beside
# the platform's.
set -e
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" -c "CREATE DATABASE keycloak OWNER \"$POSTGRES_USER\";"
