#!/bin/zsh
set -eu
cd "${0:A:h}"
runtime="$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies"
if [[ -x "$runtime/node/bin/node" ]]; then
  export PATH="$runtime/node/bin:$runtime/bin/fallback:$PATH"
fi
if ! command -v node >/dev/null || ! node -e 'process.exit(parseInt(process.versions.node) >= 24 ? 0 : 1)'; then
  echo "Node.js 24.12 以降が必要です。README.md を確認してください。"
  exit 1
fi
url=http://127.0.0.1:4317
if curl -fs "$url/api/session" | grep -q '"workspace":"local"'; then
  open "$url"
  exit 0
fi
if [[ ! -d node_modules ]] || [[ ! -f dist/index.html ]]; then
  echo "README.md の「初回の準備」を実行してください。"
  exit 1
fi
export PORT=4317
node server/local.ts &
server=$!
trap 'kill "$server" 2>/dev/null || true' EXIT INT TERM
for attempt in {1..50}; do
  if curl -fs "$url/api/session" | grep -q '"workspace":"local"'; then
    open "$url"
    break
  fi
  sleep .2
done
wait "$server"
