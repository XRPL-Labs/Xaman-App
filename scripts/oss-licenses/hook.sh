#!/usr/bin/env bash
# The step of the pre-commit hook for the Open Source Licenses list (issue 645). scripts/pre-commit.sh calls it.
#
# The list is what the generator gives: a dependency does not come in without its notice. A failure names what
# to run. It takes less than a second and needs only node_modules.
#
#   - No node_modules in this checkout (a linked worktree uses the hook of the main checkout): nothing to check
#     with. The step says so and passes. Other gates: the unit test scripts/__tests__/ossLicenses.test.js runs
#     the same check when somebody runs the unit tests (the CI workflow runs them for main and update/**, not
#     for a pull request against release/**), and `check --strict` is for the store build (its scripts are
#     not in this repository).
#   - The check reads the files of the folder, and a commit takes the staged files. So the two files that the
#     generator makes must be staged as they are in the folder: else the check passes and the commit goes in
#     without them.
#   - The generator runs under Node. The step uses node when it is there (also on a machine that has bun), so
#     the committed files and the check come from the same program.
cd "$(git rev-parse --show-toplevel)" || exit 1

FILES="src/screens/Settings/OpenSourceLicenses/licenses.json scripts/oss-licenses/state.json scripts/oss-licenses/scope.json scripts/oss-licenses/manual.json"

if [ ! -d node_modules ]; then
    echo "Open Source Licenses check skipped: no node_modules in this checkout"
    exit 0
fi

# shellcheck disable=SC2086
notStaged=$(git diff --name-only -- $FILES)
if [ -n "$notStaged" ]; then
    echo "ERROR: the Open Source Licenses list (or the scope or hand-kept file it was made from) changed and is not staged:"
    echo "$notStaged"
    echo "Run: git add $FILES"
    exit 1
fi

if command -v node >/dev/null 2>&1; then
    RUN=(node)
else
    RUN=(bun)
fi

if ! licensesError=$("${RUN[@]}" scripts/oss-licenses.js check 2>&1); then
    echo "ERROR: Check the Open Source Licenses list (scripts/oss-licenses.js)."
    echo "$licensesError"
    exit 1
fi
