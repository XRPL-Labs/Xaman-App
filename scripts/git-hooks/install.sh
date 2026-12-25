#!/usr/bin/env bash
# Installs the git hooks of this repository in the hooks folder of the clone. That folder is the one of the
# main checkout, also when this script is started in a linked worktree (all worktrees share it).
#
#   scripts/git-hooks/install.sh
#
# Run by scripts/post-install.sh (npm ci / npm install in the main checkout), or by hand.
set -e

ROOT=$(git rev-parse --show-toplevel)
HOOKS="$(cd "$(git rev-parse --git-common-dir)" && pwd)/hooks"
mkdir -p "$HOOKS"

# pre-commit: a COPY of scripts/git-hooks/pre-commit, which runs the checks of the checkout that the commit is
# made in. The copy is written next to the old hook and then moved over it. An older install made the hook a
# LINK to scripts/pre-commit.sh: a copy straight onto that link would follow it and overwrite that file.
cp "$ROOT/scripts/git-hooks/pre-commit" "$HOOKS/pre-commit.new"
chmod +x "$HOOKS/pre-commit.new"
mv -f "$HOOKS/pre-commit.new" "$HOOKS/pre-commit"

# post-merge and post-checkout: links, as before. They say when node_modules no longer matches the checkout
# after a pull or a branch switch (scripts/check-native-deps.sh).
for hook in post-merge post-checkout; do
    ln -sfn "../../scripts/git-hooks/$hook" "$HOOKS/$hook"
done

echo "git hooks installed in $HOOKS"
