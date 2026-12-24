#!/bin/sh
set -eu
export PATH="$PWD/agent-runtime/common/git-tools:$PATH"
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
cd "$dir"
export HOME="$dir" GIT_CONFIG_NOSYSTEM=1
git init -q
git config user.name Tester
git config user.email test@example.com
check() {
    expected=$1
    shift
    git commit -q --allow-empty "$@"
    count=$(git log -1 --format=%B | grep -Fxc 'Generated-with: Open AgentHub (https://open-agenthub.github.io)' || :)
    test "$count" = "$expected"
}
export AGENTHUB_COMMIT_TRAILER=0
check 0 -m baseline
export AGENTHUB_COMMIT_TRAILER=1
check 1 --amend --no-edit
check 1 -m subject -m body
git -C "$dir" -c user.name=Tester commit -q --allow-empty -m configured
test "$(git log -1 --format=%B | grep -c ^Generated-with:)" = 1
ssh-keygen -q -t ed25519 -N '' -f key
git config gpg.format ssh
git config user.signingkey "$dir/key"
echo "test@example.com $(cat key.pub)" >allowed
git config gpg.ssh.allowedSignersFile "$dir/allowed"
check 1 -S -s -m signed
git verify-commit HEAD
git log -1 --format=%B | grep '^Signed-off-by:'
check 1 --amend --no-edit
check 1 -m 'subject

Generated-with: Open AgentHub (https://open-agenthub.github.io)'
check 0 --fixup HEAD
check 0 -m 'squash! subject'
printf '%s\n' '#!/bin/sh' 'touch ran' '! grep -q Generated-with "$1"' >.git/hooks/commit-msg
chmod +x .git/hooks/commit-msg
check 0 -m hooked
test -f ran
if [ -n "${COMMITLINT:-}" ]; then
    printf '%s\n' '#!/bin/sh' 'exec "$COMMITLINT" --edit "$1"' >.git/hooks/commit-msg
    echo 'module.exports = {rules: {"type-empty": [2, "never"]}}' >commitlint.config.cjs
    check 0 -s -S -m 'feat: signed lint check'
    git verify-commit HEAD
    if git commit --allow-empty -m invalid; then exit 1; fi
fi
rm .git/hooks/commit-msg
# A missing probe utility must leave the original Git invocation intact.
mkdir broken
ln -s /bin/false broken/grep
PATH="$dir/broken:$PATH" git commit --allow-empty -m fallback
test "$(git log -1 --format=%B)" = fallback
git config commit.template "$dir/template"
echo 'subject' >template
check 0 -m template
git config --unset commit.template
branch=$(git branch --show-current)
git checkout -qb topic
check 1 -m topic
git checkout -q "$branch"
git merge --no-ff --no-commit topic
check 0 -m integration
check 0 --amend --no-edit
