#!/usr/bin/env bash

# Every CI job of this repository runs on our own runners, never on a machine of GitHub.
#
# The rule, for each file in .github/workflows:
#   - each `runs-on` is ONE line that names `self-hosted`, for example: runs-on: [ self-hosted, macOS, ARM64 ]
#     (a plain key at the start of its line; the word in any other form on a line that is not a comment fails)
#   - no expression in `runs-on` (the value must be readable here)
#   - no call of a reusable workflow file (the called file would select the runner)
#   - each file has a `runs-on` (a file that this check can not read must not pass)
#
# Runs in the pre-commit hook and in the `validate` workflow. It needs bash and grep only: the runners have
# no Node before the set-up step.
#
# Usage: scripts/check-workflow-runners.sh [folder with the workflow files]

DIR="${1:-$(cd "$(dirname "$0")/.." && pwd)/.github/workflows}"
status=0

fail() {
    echo "[✗] $1"
    status=1
}

shopt -s nullglob
files=("$DIR"/*.yml "$DIR"/*.yaml)
if [ "${#files[@]}" -eq 0 ]; then
    echo "[✗] no workflow file found in $DIR"
    exit 1
fi

for file in "${files[@]}"; do
    name=$(basename "$file")
    found=0
    # every line with the word, in any form (a quoted key, a key inside braces): only the plain form passes
    while IFS= read -r line; do
        number=${line%%:*}
        text=${line#*:}
        # a comment line
        if [[ "$text" =~ ^[[:space:]]*# ]]; then
            continue
        fi
        if ! [[ "$text" =~ ^[[:space:]]*runs-on:(.*)$ ]]; then
            fail "$name:$number: runs-on is not a plain key at the start of its line"
            continue
        fi
        found=1
        # the value, without a comment at the end of the line
        value=$(printf '%s' "${BASH_REMATCH[1]}" | sed -e 's/[[:space:]]#.*$//' -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//')
        if [ -z "$value" ]; then
            fail "$name:$number: runs-on has no value on its line (write it as one line with self-hosted)"
        elif printf '%s' "$value" | grep -q '\${{'; then
            fail "$name:$number: runs-on is an expression: $value"
        elif ! printf '%s' "$value" | grep -qE '(^|[^A-Za-z0-9_-])self-hosted([^A-Za-z0-9_-]|$)'; then
            fail "$name:$number: runs-on does not name self-hosted: $value"
        fi
    done < <(grep -n 'runs-on' "$file")

    if [ "$found" -eq 0 ]; then
        fail "$name: no runs-on line found"
    fi

    # a job that calls another workflow file: uses: owner/repo/.github/workflows/file.yml@ref or ./.github/workflows/file.yml
    while IFS= read -r line; do
        fail "$name:${line%%:*}: a call of a reusable workflow file (that file would select the runner)"
    done < <(grep -nE '^[[:space:]]*(-[[:space:]]+)?uses[[:space:]]*:.*\.github/workflows/' "$file")
done

if [ "$status" -ne 0 ]; then
    echo "    Every job must run on our own runners: runs-on: [ self-hosted, macOS, ARM64 ]"
    exit 1
fi

echo "[✓] every workflow job runs on our own runners (${#files[@]} files)"
