#!/usr/bin/env bash
set -euo pipefail
kit=$(dirname "$(realpath "$0")")
base=$(git rev-parse --verify "${1:?starting point}^{commit}")
result=$(git rev-parse --verify "${2:?candidate}^{commit}")
out=$(realpath -m "${3:?new output directory}")
git merge-base --is-ancestor "$base" "$result"
mkdir "$out"
mkdir "$out/workspace"

git diff --no-renames --no-color --no-ext-diff --no-textconv --binary "$base" "$result" -- . \
  ':(exclude)AGENTS.md' ':(exclude)README.md' ':(exclude)VALIDATION.md' \
  ':(exclude)docs/**' ':(exclude)eval/**' |
  sed -E '/^index [[:xdigit:]]+\.\.[[:xdigit:]]+( [0-7]{6})?$/d' > "$out/solution.diff"
git archive "$result" | tar -x -C "$out/workspace"
cd "$out/workspace"
if npm ci --no-audit --no-fund > "$out/install.log" 2>&1 &&
  npm run check > "$out/check.log" 2>&1; then
  echo pass > "$out/repository-gate"
else
  echo fail > "$out/repository-gate"
fi

run_build() {
  local path="$1" name="$2" filter="$3"
  if npm run build -- --base "$path" > "$out/$name-build.log" 2>&1; then
    cp -R dist "$out/$name-artifact"
    AUDIT_BASE="$path" PLAYWRIGHT_JSON_OUTPUT_FILE="$out/$name-probes.json" \
      npx --no-install playwright test --config .audit-playwright.config.ts --reporter=json \
      --grep "$filter" > "$out/$name-probes.log" 2>&1 || true
  fi
}

install -m 0644 "$kit/probes.spec.ts" tests/.audit-probes.spec.ts
install -m 0644 "$kit/fixture.ts" tests/.audit-fixture.ts
install -m 0644 "$kit/playwright.config.ts" .audit-playwright.config.ts
run_build / root '^.*P[1-7] '
run_build /poland-electricity-dashboard/ subpath '^.*P8 '
python3 "$kit/score.py" "$out"
