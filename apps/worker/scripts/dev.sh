#!/bin/sh

# Node 24 watch mode aborts during shutdown if an optional env file is missing.
env_file=../../.env.local
if [ -f "$env_file" ]; then
  exec node --watch --env-file="$env_file" src/index.ts "$@"
fi

exec node --watch src/index.ts "$@"
