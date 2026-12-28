#!/usr/bin/env bash
# QA checks for docs/stories/office-commits-per-github-account.md, on the container Office that
# qa/office-commits-per-github-account.run.sh installs in a test home. It starts nothing. Run (the runner does):
#   QA_HOME=<test home> QA_STATE=<the runner's folder> bash qa/office-commits-per-github-account.sh <id> ...
# Each id is a state the runner has just made: git | E1 | E1:task | E1:kit | E2 | E3 | E4 | E5 | U:steps |
# U:kept | U:github | U:gone:uninstall | U:gone:mac | U:reason
# How the commits are made: the installed image's own code (/opt/pazmo-office/src/team/branch.ts) runs in the installed
# container, on the clones the Office made, and `git log` reads the author and committer. On github.example.test (a
# local stand-in for a company GitHub) every function runs whole, pushes included. On github.com nothing is pushed: the
# handover commit is the Office's commitAll, the merge and the revert are the same git commands without their push.
# The kit commit is made as a kit session makes it (src/team/kit-session.ts): the Office's readGitAuthor for the repo's
# address, given to git as GIT_AUTHOR_* and GIT_COMMITTER_* in a work copy without an origin. No claude runs here.
# The runner's --claude: E1:task reads what a real Task pushed to the stand-in's repo (GHE_GIT=<the bare repo>
# STORY=<number>); E1:kit makes a commit in the running kit container the Office started for that repo (KIT=<its name>).
set -u
QA_HOME="${QA_HOME:?set QA_HOME}"
QA_STATE="${QA_STATE:?set QA_STATE}"
QA_NAME="${QA_NAME:-pazmo-qa}"
case "$QA_NAME" in pazmo-qa | pazmo-qa-*) ;; *) echo "FAIL setup: $QA_NAME is not a QA Office"; exit 2 ;; esac
[ "$(cd "$QA_HOME" && pwd -P)" != "$(cd ~ && pwd -P)" ] || { echo "FAIL setup: QA_HOME is this user's own home"; exit 2; }
export DOCKER_CONFIG="$QA_HOME/.pazmo/docker"
dk() { /opt/homebrew/bin/docker --host "unix://$QA_HOME/.colima/$QA_NAME/docker.sock" "$@"; }
. "$QA_STATE/names"
LOG="$QA_STATE/install.log"
failed=0
pass() { echo "PASS $1 $2"; }
bad() { echo "FAIL $1 $2"; failed=1; }

# commits <remote> <push|local>: "<kind><TAB><author> / <committer>" of each commit the Office makes in that repo.
commits() {
  dk exec -i "$QA_NAME" node --input-type=module - "$1" "$2" <<'JS'
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const b = await import("/opt/pazmo-office/src/team/branch.ts");
const { kitRepoUrl } = await import("/opt/pazmo-office/src/team/kit-lane.ts");
const { toolContainerEnv } = await import("/opt/pazmo-office/src/runtime/container.ts");
const [remote, mode] = process.argv.slice(2);
const env = { home: process.env.HOME, pathEnv: process.env.PATH };
// The person who wrote what is in the repo already, for the commits that are not the Office's.
const other = { GIT_AUTHOR_NAME: "Someone Else", GIT_AUTHOR_EMAIL: "else@example.com", GIT_COMMITTER_NAME: "Someone Else", GIT_COMMITTER_EMAIL: "else@example.com" };
const git = (cwd, args, more = {}) => execFileSync("git", args, { cwd, env: { ...process.env, ...toolContainerEnv(), ...more }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const team = JSON.parse(readFileSync(join(env.home, ".local/share/pazmo-agent-office/team/team.json"), "utf8"));
const repo = team.repos.find((r) => r.remote === remote)?.project;
if (!repo) throw new Error(`the Office has no clone of ${remote}`);
if (git(repo, ["remote", "get-url", "origin"]) !== `https://${remote}.git`) throw new Error("another origin");
const say = (kind, cwd, sha) => console.log(`${kind}\t${git(cwd, ["log", "-1", "--format=%an <%ae> / %cn <%ce>", sha])}`);
const tmp = mkdtempSync(join(env.home, "qa-commits-"));
const checkout = join(tmp, "story-checkout");
const n = 100000 + Math.floor(Math.random() * 800000);
const [storyBase, one, two] = [`feature/story-${n}/base`, `feature/story-${n}/task-1`, `feature/story-${n}/task-2`];
try {
  const main = await b.fetchBaseTip(repo, "main", env);
  await b.ensureCheckout(repo, checkout, env);
  if (mode === "push") {
    await b.pushStoryBase(repo, storyBase, main, env);
    await b.startTaskBranch(checkout, { branch: one, storyBase, repo }, env);
    writeFileSync(join(checkout, `a-${n}.txt`), "1\n");
    const first = (await b.commitAll(checkout, "QA: Task 1", env)).sha;
    await b.pushTaskBranch(checkout, one, first, env);
    say("handover", checkout, first);
    await b.startTaskBranch(checkout, { branch: two, storyBase, repo }, env);
    writeFileSync(join(checkout, `b-${n}.txt`), "1\n");
    await b.commitAll(checkout, "QA: Task 2", env);
    // Task 1 merged into the Story base on GitHub meanwhile.
    git(checkout, ["push", "-q", "origin", `${first}:refs/heads/${storyBase}`]);
    const merged = await b.mergeStoryBase(checkout, storyBase, env);
    if (merged.kind !== "merged" || git(checkout, ["rev-list", "--parents", "-n1", merged.sha]).split(" ").length !== 3) throw new Error(`mergeStoryBase: ${merged.kind}`);
    say("merge-into-task", checkout, merged.sha);
    // Someone else's commit on main, then the approved Story takes main in.
    const wt = join(tmp, "else");
    git(repo, ["worktree", "add", "-q", "--detach", wt, main]);
    appendFileSync(join(wt, "README.md"), `${n}\n`);
    git(wt, ["commit", "-qam", "QA: someone else"], other);
    git(wt, ["push", "-q", "origin", "HEAD:refs/heads/main"]);
    const ready = await b.prepareStoryMerge(checkout, { storyBase, baseBranch: "main", verified: first, repo }, env);
    if (ready.kind !== "merged") throw new Error(`prepareStoryMerge: ${ready.kind}`);
    say("merge-main", checkout, ready.head);
    // The Story merged into dev by a person, then taken back by the Office.
    git(wt, ["merge", "-q", "--no-ff", "-m", "QA: PR into dev", first], other);
    const dev = git(wt, ["rev-parse", "HEAD"]);
    git(wt, ["push", "-q", "origin", `+${dev}:refs/heads/dev`]);
    const back = await b.revertDevMerge(checkout, { devBranch: "dev", merges: [{ commit: dev, head: first }], branch: `feature/story-${n}/revert-dev-${dev.slice(0, 12)}`, repo }, env);
    if (back.kind !== "pushed") throw new Error(`revertDevMerge: ${back.kind}`);
    say("revert", checkout, back.head);
    git(repo, ["worktree", "remove", "--force", wt]);
  } else {
    git(checkout, ["checkout", "-q", "-b", one, main]);
    writeFileSync(join(checkout, `a-${n}.txt`), "1\n");
    const first = (await b.commitAll(checkout, "QA: Task 1", env)).sha;
    say("handover", checkout, first);
    git(checkout, ["checkout", "-q", "-b", two, main]);
    writeFileSync(join(checkout, `b-${n}.txt`), "1\n");
    await b.commitAll(checkout, "QA: Task 2", env);
    git(checkout, ["merge", "--no-ff", "--no-edit", "-m", "Merge the Story base into the Task branch", one]);
    say("merge", checkout, "HEAD");
    git(checkout, ["revert", "--no-edit", "-m", "1", "HEAD"]);
    say("revert", checkout, "HEAD");
  }
  const author = await b.readGitAuthor(kitRepoUrl(remote), env);
  if (!author) throw new Error("readGitAuthor: none");
  const kit = join(tmp, "kit");
  mkdirSync(kit);
  git(kit, ["init", "-q", "-b", "main"]);
  writeFileSync(join(kit, "a.txt"), "1\n");
  git(kit, ["add", "-A"]);
  git(kit, ["commit", "-qm", "QA: kit"], { GIT_AUTHOR_NAME: author.name, GIT_AUTHOR_EMAIL: author.email, GIT_COMMITTER_NAME: author.name, GIT_COMMITTER_EMAIL: author.email });
  say("kit", kit, "HEAD");
} finally {
  try { git(repo, ["worktree", "remove", "--force", checkout]); } catch {}
  for (const branch of [one, two]) try { git(repo, ["branch", "-q", "-D", branch]); } catch {}
  rmSync(tmp, { recursive: true, force: true });
}
JS
}

# same <id> <remote> <push|local> <"Name <email>">: every commit's author and committer are exactly that person.
same() {
  local out line kind who kinds="" want="$4 / $4" count=4 wrong=0
  [ "$3" = push ] && count=5
  out=$(commits "$2" "$3" 2>"$QA_STATE/commits.err") || { bad "$1" "$2: $(grep -vE '^ +at |^$|^node:' "$QA_STATE/commits.err" | head -5 | tr '\n' ' ' | cut -c1-400)"; return; }
  while IFS=$'\t' read -r kind who; do
    kinds="$kinds $kind"; count=$((count - 1))
    [ "$who" = "$want" ] || { bad "$1" "$2 $kind: \"$who\", expected \"$want\""; wrong=1; }
  done <<<"$out"
  [ "$count" = 0 ] || { bad "$1" "$2: only these commits were made:$kinds"; return; }
  [ "$wrong" = 1 ] || pass "$1" "$2: author / committer \"${5:-$want}\" on:$kinds"
}

# has <id> <exact line of the install log>
has() { if grep -qxF -- "$2" "$LOG"; then pass "$1" "\"$2\""; else bad "$1" "the install log has no line \"$2\""; fi; }
# hides <id>: no name or email of the test Mac's git shows in the install log.
hides() {
  local v; for v in "$HOME_NAME" "$HOME_MAIL" "$WORK_NAME" "$WORK_MAIL" "$WORK_MAIL2"; do
    if grep -qF -- "$v" "$LOG"; then bad "$1" "the install log shows \"$v\""; return; fi; done
  pass "$1" "no name or email in the install log"; }
COPIED="Office의 커밋 작성자로 이 Mac의 git 이름과 이메일을 넣었습니다"
STEPS="==> 필요한 프로그램 설치|==> Office 준비|==> Claude 로그인|==> GitHub 로그인|==> 내 Mac 연결|"
volume() { dk run --rm -i -v "$QA_NAME-data:/home/node" "$(cat "$QA_STATE/image")" "$@"; }

for id in "$@"; do
  case "$id" in
    git)
      v=$(dk exec "$QA_NAME" git --version); m=$(sed -E 's/git version ([0-9]+)\.([0-9]+).*/\1 \2/' <<<"$v"); read -r a b <<<"$m"
      if [ "$a" -gt 2 ] || { [ "$a" = 2 ] && [ "$b" -ge 36 ]; }; then pass E1 "the Office image has $v (hasconfig needs 2.36)"; else bad E1 "the Office image has $v, too old for hasconfig"; fi ;;
    E1) same E1 "$HUB_REPO" local "$WORK_NAME <$WORK_MAIL>"; has E1 "$COPIED" ;;
    E1:task)
      base="feature/story-$STORY/base"; branch=$(git -C "$GHE_GIT" for-each-ref --format='%(refname:short)' "refs/heads/feature/story-$STORY/task-*" | head -1)
      got=$(git -C "$GHE_GIT" log --format='%an <%ae> / %cn <%ce>' "$base..${branch:-$base}" 2>/dev/null); want="$WORK_NAME <$WORK_MAIL> / $WORK_NAME <$WORK_MAIL>"
      if [ -n "$got" ] && [ "$(sort -u <<<"$got")" = "$want" ]; then pass E1 "a real Task pushed $branch: $(wc -l <<<"$got" | tr -d ' ') commit(s), author / committer \"$want\""; else bad E1 "a real Task: branch \"${branch:-none}\", commits by \"$got\""; fi ;;
    E1:kit)
      got=$([ -n "${KIT:-}" ] && dk exec "$KIT" sh -c 'd=$(mktemp -d) || exit 1; cd "$d" && git init -q && git commit -q --allow-empty -m QA && git log -1 --format="%an <%ae> / %cn <%ce>"; rm -rf "${d:?}"' 2>&1)
      if [ "$got" = "$WORK_NAME <$WORK_MAIL> / $WORK_NAME <$WORK_MAIL>" ]; then pass E1 "a commit in the kit container the Office started for $GHE_REPO: author / committer \"$got\""; else bad E1 "a commit in the kit container (${KIT:-none was started}): \"$got\""; fi ;;
    E2)
      same E1 "$GHE_REPO" push "$WORK_NAME <$WORK_MAIL>"
      same E2 "$GHE_REPO" push "$WORK_NAME <$WORK_MAIL>"
      same E2 "$HUB_REPO" local "$HOME_NAME <$HOME_MAIL>" ;;
    E3)
      same E3 "$HUB_REPO" local "$HOME_NAME <$HOME_MAIL>"
      same E3 "$GHE_REPO" push "$HOME_NAME <$HOME_MAIL>"; has E3 "$COPIED" ;;
    E4)
      same E4 "$GHE_REPO" push "$WORK_NAME <$WORK_MAIL2>"
      same E4 "$HUB_REPO" local "$HOME_NAME <$HOME_MAIL>"
      if dk exec "$QA_NAME" sh -c 'cat ~/.gitconfig; cat ~/.pazmo-git-authors/*/*' | grep -qF -e by-hand -e "$WORK_MAIL"; then bad E4 "the value set by hand is still there"; else pass E4 "nothing of the value set by hand is left"; fi ;;
    E5)
      if d=$(diff "$QA_STATE/mac.before" "$QA_STATE/mac.after"); then pass E5 "the Mac's git settings and repo are byte for byte as before ($(wc -l <"$QA_STATE/mac.after" | tr -d ' ') files)"; else bad E5 "changed on the Mac: $(head -5 <<<"$d" | tr '\n' ' ')"; fi
      left=$(ls -A "$QA_STATE/tmp"); if [ -z "$left" ]; then pass E5 "no temporary folder is left"; else bad E5 "left in TMPDIR: $left"; fi ;;
    U:steps)
      got=$(grep '^==> ' "$LOG" | tr '\n' '|'); if [ "$got" = "$STEPS" ]; then pass U:steps "$got"; else bad U:steps "$got, expected $STEPS"; fi
      hides U:steps ;;
    U:kept)
      has U:noauthor "이 Mac의 git에 이름이나 이메일이 없어, Office에 전에 넣은 커밋 작성자를 그대로 씁니다."
      same U:noauthor "$HUB_REPO" local "$HOME_NAME <$HOME_MAIL>"
      same U:noauthor "$GHE_REPO" push "$HOME_NAME <$HOME_MAIL>" ;;
    U:github)
      has U:noauthor "이 Mac의 git에 이름이나 이메일이 없어, Office의 커밋 작성자로 GitHub 계정(github.com)의 이름과 GitHub noreply 주소를 씁니다. 바꾸려면 Mac에서 git config --global user.name과 user.email을 정한 뒤 설치 명령을 다시 실행하세요."
      if grep -qxF -- "$COPIED" "$LOG"; then bad U:noauthor "the log also says \"$COPIED\""; fi
      want=$(dk exec "$QA_NAME" gh api user --hostname github.com --jq '(.name // .login) + " <" + (.id|tostring) + "+" + .login + "@users.noreply.github.com>"')
      same U:noauthor "$HUB_REPO" local "$want" "the GitHub account's name and noreply address" ;;
    U:gone:*)
      # After uninstall or mac disconnect: its words, and nothing of any author in the Office's data.
      what=${id#U:gone:}
      if grep -qF -- "Office 데이터에서 claude와 GitHub 로그인, 트래커 토큰, 커밋 작성자를 지웠습니다" "$QA_STATE/$what.log"; then pass "U:$what" "\"Office 데이터에서 claude와 GitHub 로그인, 트래커 토큰, 커밋 작성자를 지웠습니다\""; else bad "U:$what" "it said: $(tail -3 "$QA_STATE/$what.log" | tr '\n' ' ')"; fi
      left=$(volume sh -c 'cd; ls -d .pazmo-git-authors 2>/dev/null; git config --global --list | grep -iE "^(user\.(name|email)|includeif)"; grep -rlE "@example\.(com|net)" .gitconfig* .config 2>/dev/null')
      if [ -z "$left" ]; then pass "U:$what" "no commit author, conditional setting or author file is left in the Office's data"; else bad "U:$what" "left: $(tr '\n' ' ' <<<"$left" | cut -c1-240)"; fi ;;
    U:reason)
      # The author is gone: what a handover says then, on the Office's own data.
      got=$(volume node --input-type=module - 2>&1 <<'JS'
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
const b = await import("/opt/pazmo-office/src/team/branch.ts");
const env = { home: process.env.HOME, pathEnv: process.env.PATH };
const dir = mkdtempSync("/tmp/qa-");
execFileSync("git", ["init", "-q", dir]);
execFileSync("git", ["-C", dir, "remote", "add", "origin", "https://github.com/x/y.git"]);
writeFileSync(`${dir}/a`, "1");
console.log(await b.commitAll(dir, "x", env).then(() => "committed", (e) => e.message));
console.log(String(await b.readGitAuthor("https://github.com/x/y.git", env)));
JS
)
      want="커밋 작성자(git user.name·user.email)가 없어 커밋하지 못했습니다. Mac에서 git config --global user.name과 user.email을 정한 뒤 설치 명령을 다시 실행하세요."
      if [ "$got" = "$want
null" ]; then pass U:reason "\"$want\" (and a kit session gets no author)"; else bad U:reason "it said: $got"; fi ;;
    *) bad "$id" "unknown check" ;;
  esac
done
exit $failed
