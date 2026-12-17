#!/usr/bin/env bash
# Usage: bash supabase/gen-setup.sh
# Regenerates supabase/setup.sql: header, every migration in order, then seed.sql.
set -euo pipefail
cd "$(dirname "$0")"
{
  sed -n '1,8p' setup.sql
  first=1
  for f in migrations/*.sql seed.sql; do
    [ $first -eq 1 ] || printf '\n'
    first=0
    printf -- '-- >>> %s\n\n' "$f"
    cat "$f"
  done
} > setup.sql.new
mv setup.sql.new setup.sql
