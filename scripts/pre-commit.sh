#!/usr/bin/env bash

# The checks before a commit. The installed hook (.git/hooks/pre-commit, a copy of scripts/git-hooks/pre-commit)
# runs this file of the checkout that the commit is made in.
#
# node_modules/.bin/{eslint,tsc} are copies, not npm symlinks, so
# require('../package.json') / require('../lib/tsc.js') miss. Invoke the
# real package CLIs; prefer bun when present.
ROOT=$(git rev-parse --show-toplevel)
cd "$ROOT"

# never commit a private key: the over-the-air signing key lives on the build machine only, the repo
# carries just its public certificate (certs/ota-certificate.pem)
while IFS= read -r -d '' file; do
    if git show ":$file" 2>/dev/null | grep -qE -e '-----BEGIN ([A-Z0-9]+ )*PRIVATE KEY-----'; then
        echo "ERROR: $file contains a private key. Never commit private keys."
        exit 1
    fi
done < <(git diff --cached --name-only -z --diff-filter=ACMR)

if command -v bun >/dev/null 2>&1; then
    RUN=(bun)
else
    RUN=(node)
fi

ESLINT="$ROOT/node_modules/eslint/bin/eslint.js"
TSC="$ROOT/node_modules/typescript/bin/tsc"

files=$(git diff --cached --name-only --diff-filter=ACM | grep -E '\.(js|jsx|ts|tsx)$')
if [ -n "$files" ]; then
    # Check for any linting errors. The check also fails when eslint itself stops (an exit code that is not 0
    # with nothing on stdout: a config it can not load, a missing package): before, such a stop gave an empty
    # answer and the commit went through without a lint.
    lintError=$("${RUN[@]}" "$ESLINT" --quiet $files 2>&1)
    lintStatus=$?
    if [ "$lintStatus" -ne 0 ] || [[ -n "$lintError" ]]; then
        if [ "$lintStatus" -ge 2 ]; then
            echo "ERROR: eslint did not run (exit code $lintStatus), so the staged files are not checked."
        else
            echo "ERROR: Check eslint hints."
        fi
        echo "$lintError"
        exit 1
    fi

    # check tsc for only relevant files
    typeScriptFiles=$(echo $files | tr ' ' '\n' | grep -E '\.(ts|tsx)$')
    if [[ -z "$typeScriptFiles" ]]; then
        echo "No TypeScript files changed. Skipping TSC check."
    else
        tscError=$("${RUN[@]}" "$TSC" --noEmit 2>&1)
        tscStatus=$?
        if [ "$tscStatus" -ne 0 ] || [[ -n "$tscError" ]]; then
            echo "ERROR: Check TSC hints."
            echo "$tscError"
            exit 1
        fi
    fi
fi

# checking for any translations mismatch
translationsError=$("${RUN[@]}" scripts/locales.js --check 2>&1)
if [[ -n "$translationsError" ]]; then
    echo "ERROR: Check translation files hints."
    echo "$translationsError"
    exit 1
fi

# the Open Source Licenses list is what the generator gives (issue 645). This hook is also the hook of every
# linked worktree: a branch from before that script has no step to run.
if [ -f scripts/oss-licenses/hook.sh ]; then
    bash scripts/oss-licenses/hook.sh || exit 1
else
    echo "Open Source Licenses check skipped: this branch has no scripts/oss-licenses/hook.sh"
fi

# guard production endpoint values
scripts/check-endpoints.sh || exit 1

# every CI job runs on our own runners, never on a machine of GitHub
bash scripts/check-workflow-runners.sh || exit 1
