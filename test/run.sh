#!/bin/sh
# Usage: sh test/run.sh <scratch folder>. Builds a test bundle and checks the engine end to end.
set -e
S="$1"; mkdir -p "$S"
[ -f "$S/fix/p.pptx" ] || python test/fixtures.py "$S/fix"
npx tsc -p . & npx vite build --mode test --outDir "$S/dist-test" --logLevel error & wait
node test/engine.mjs "$S/dist-test" "$S/fix" "$S/out"
PYTHONIOENCODING=utf8 python test/check.py "$S/fix" "$S/out"
