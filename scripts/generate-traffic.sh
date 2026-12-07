#!/usr/bin/env bash
# Genera tráfico contra la app para que el dashboard tenga datos (incluye 4xx a propósito).
# Uso: ./scripts/generate-traffic.sh [URL] [segundos]
set -euo pipefail
URL="${1:-http://localhost:30080}"
DURATION="${2:-300}"
end=$((SECONDS + DURATION))
echo "Enviando tráfico a $URL durante ${DURATION}s (Ctrl+C para detener)"
while [ $SECONDS -lt $end ]; do
  id=$(curl -fs -X POST "$URL/api/tasks" -H 'Content-Type: application/json' \
        -d "{\"title\":\"tarea $RANDOM\"}" | sed -E 's/.*"id":([0-9]+).*/\1/') || id=""
  curl -fs "$URL/api/tasks" >/dev/null || true
  [ -n "$id" ] && curl -fs -X PATCH "$URL/api/tasks/$id" -H 'Content-Type: application/json' -d '{"done":true}' >/dev/null || true
  curl -s "$URL/api/tasks/999999" >/dev/null || true           # 404
  curl -s -X POST "$URL/api/tasks" -H 'Content-Type: application/json' -d '{}' >/dev/null || true  # 400
  [ -n "$id" ] && [ $((RANDOM % 3)) -eq 0 ] && curl -fs -X DELETE "$URL/api/tasks/$id" >/dev/null || true
  curl -fs "$URL/health" >/dev/null || true
  sleep 0.2
done
