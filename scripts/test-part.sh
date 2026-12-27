#!/bin/bash
# usage: test-part.sh <part> <parts>
# Runs one part of the tests. Every file belongs to exactly one part.
set -euo pipefail
part=$1
parts=$2
files=()
index=0
for file in tests/unit/*.spec.ts tests/functional/*.spec.ts; do
  if [ $((index % parts + 1)) -eq "$part" ]; then files+=(--files "${file#tests/}"); fi
  index=$((index + 1))
done
echo "Part $part of $parts: $((${#files[@]} / 2)) files out of $index"
node ace test "${files[@]}"
