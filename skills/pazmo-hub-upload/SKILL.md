---
name: pazmo-hub-upload
description: Use when the PL asks to put what this conversation worked out on the team Hub (for example "허브에 올려줘", "직접 수행으로 허브에 올려줘", "EEVEE-77에 붙여서 허브에 올려줘" or "put this on the Hub"), asks how the Hub's kit plans are going (for example "허브 기획 어떻게 됐어?"), answers a kit question, a plan or a final review you showed from the Hub (for example "승인", "수락" or "고쳐서 수락"), or when a team member asks about their 작업 기록 (for example "작업 기록 켜 줘", "작업 기록 켜졌어?", "작업 기록 안내 글 보여 줘", "이 프로젝트 Jira는 ABC로 해 줘" or "토큰 넣어 줘"). Starts a kit plan on the Hub at once from a summary of the conversation with `~/.pazmo/bin/pazmo-office team plan start`, shows the PL's plans with `team plan status`, sends only the PL's own answer, 계획 승인 or final review call with `team plan answer`, `approve` or `review`, and handles 작업 기록 with `tracker`.
---

# Kit plans on the team Hub, from this conversation

## When to use

The PL (the person who leads the work, owner of every repo of a Hub project) talked the work through with you and
wants the team Hub to plan and build it, or wants to follow and answer the plans already there.

- "허브에 올려줘", or any other way of asking to put this work on the Hub: **start a kit plan** (below). Always, also
  when this conversation holds a Story file in the older story-qa shape or a kit plan file: "허브에 올려줘" never runs
  `team upload` and never writes its Task file (the last section is about that command).
- "허브 기획 어떻게 됐어?", or any other question about the PL's plans on the Hub: **show the PL's plans**.
- The PL's word to a kit question, a plan or a final review you showed from the Hub: **send it**.
- "작업 기록 켜 줘", "작업 기록 꺼 줘", "작업 기록 켜졌어?", "작업 기록 안내 글 보여 줘", "이 프로젝트 Jira는 ABC로
  해 줘", "토큰 넣어 줘", or any other question about 작업 기록 (the Office's records in the team's tracker): **작업
  기록** (below). This one is for every team member, not only the PL.

Use this only on the person's own Mac, the one the Hub's install line (`curl -fsSL https://<hub>/install.sh | sh`, on
the Hub's /mac page) connected. The folder this conversation runs in does not matter.

What happens on the Hub after the start is what happens to a plan started from the Hub web's **새 Story**: the PL's
Office proposes how to split the work over the project's repos, and as soon as that proposal arrives the first repo's
share starts (a plan started here does not wait for [이대로 시작]). Each repo's share is one kit `/story` session in
that repo, run by that repo owner's Office (by the PL's own Office with **직접 수행**), one repo after another. The PL
answers the kit's questions, approves its plan (계획 승인) and gives the final review call on the Hub's plan page, or
here. The kit runs in those Offices, never on this Mac: do not install the pazmo-story-to-dev plugin or run its
`/story` here for a Hub plan. The plan's records in the team's tracker (작업 기록: its Story, a Task per repo share,
dates, work time and states) are made by the Offices too, so you never post them to a tracker yourself.

## The command

`~/.pazmo/bin/pazmo-office team plan <action>` is the Mac's own command the install line put there. The Office runs in
a container on its own VM, so the Mac has no Office of its own: the command hands everything to the Office, which talks
to the Hub over this Mac's connection. The Office must be on (the Hub's /mac page shows `Office 켜짐`). Where Office
runs on the Mac itself instead, the command is `pazmo-office team plan` with the same options (and `--data-dir PATH`).

It prints JSON on success. A refusal prints `{"code":"…","error":"…"}` with a plain Korean sentence and exits nonzero
(see Errors).

The PL's words (the request, an answer, a note) go with `--text -` on standard input, through a quoted here-document so
that the shell changes nothing in them; never in another option:

```sh
~/.pazmo/bin/pazmo-office team plan <action> <its options> --text - <<'PAZMO_TEXT_END'
<the words, exactly>
PAZMO_TEXT_END
```

The end line (`PAZMO_TEXT_END`) must not be a line of the words. `--text <file>` reads a file instead.
`~/.pazmo/bin/pazmo-office team plan --guide` (and `team upload --guide`) prints this file.

## Talking to the PL

Talk to the PL in the language the PL uses in this conversation. Two kinds of words stay word for word, whatever that
language is: what the command prints for the PL (the Hub's `error` sentence of a refusal; the kit's words, plan text
and final review text) and the lines this guide gives in code for you to say (`허브에 기획을 시작했습니다.`,
`지금 PL의 답을 기다리는 것이 없습니다.`, `보냈습니다.`, `그사이 기획이 바뀌었습니다.` and the others). Your own words
around them (what happened, how to go on, a question) are in the PL's language: a PL who talks Korean gets Korean
before and after the Hub's sentence, never English around it.

## Start a kit plan ("허브에 올려줘")

Do it at once: do not show the request first and do not ask whether to send it. The one question you may ask is the
project's (step 2). A plan started by mistake is stopped with [취소] on its plan page.

1. Write the request (the plan's "하고 싶은 일") from this conversation, in the PL's language, as plain text or
   Markdown. It holds only what the conversation said, in these parts, each only when the conversation has something
   for it:
   - 무엇을 왜 만드는지: what is to be built and why.
   - 정한 것: what the PL decided in the conversation, in the PL's own words or by plainly saying yes to a suggestion.
   - 뺀 것: only what the PL said to leave out of the work (not what you leave out of this text).
   - 남은 질문: the questions raised in the conversation and left open.
   - A kit plan file written in this conversation (for example `docs/stories/<slug>.md` from the kit's `/story`): its
     text, under a heading that names its path.

   A part the conversation has nothing for is left out, heading and all: never fill it, and never write that there is
   nothing for it (`없음`, `대화에서 정한 것이 없습니다` or the like). Add nothing of your own: no requirement,
   decision, question, risk or suggestion that nobody in the conversation raised. What is still open is the kit's to
   ask the PL, and the repos' kit sessions read this text as the PL's. A conversation that only said what to build,
   why, and two things decided gives a request with 무엇을 왜 만드는지 and 정한 것, and nothing else.

   A suggestion of yours (to decide something, or to leave something out) goes into neither 정한 것 nor 뺀 것 unless
   the PL plainly said yes to it. One the PL did not answer, or answered with something else, stays out of both: your
   "환불은 이번 범위에서 빼죠" followed by the PL's "환불 승인자는 아직 몰라요" is no 뺀 것.

   Leave out every token, password, API key, secret, connection detail (an address with a login in it, a connection
   string, a host with its account) and personal data (phone numbers, email addresses, home addresses, ID or account
   numbers, customer records). When you left any out, end the request with the line
   `대화에 있던 <뺀 것의 종류>는 이 글에서 뺐습니다.`, naming the kinds and never the values. At most 64KB.

   Also write a title: one line, at most 200 characters, naming the work (for example `결제 기능`), without `'`.
2. Pick the project. Run `~/.pazmo/bin/pazmo-office team plan projects`. It prints
   `{"projects":[{"id":"…","name":"쿠폰 개편","repos":["app-be","app-fe"]}]}`: the projects whose repos are all the
   PL's, the only ones the PL may start a plan in.
   - The PL named a project: use it (`--project '<name>'`), also when the list does not have it; the Hub then says why
     it cannot.
   - One project in the list: use it.
   - Several: use the one this conversation names (by the project's name or its repos'), or else the one whose repos
     hold the current folder's repo (its `git remote get-url origin` or its folder name). When that still leaves more
     than one, ask the PL once, `어느 프로젝트에 올릴까요?`, with the names of the projects in the list, and use the
     one the PL answers.
   - None: go on without `--project`; the start refuses with the Hub's sentence.
3. Start it:

   ```sh
   ~/.pazmo/bin/pazmo-office team plan start --title '<title>' --project '<project id>' --text - <<'PAZMO_TEXT_END'
   <the request>
   PAZMO_TEXT_END
   ```

   Add `--direct` only when the PL asked for 직접 수행 (for example "직접 수행으로 허브에 올려줘"): every repo's share
   then runs on the PL's own Office, and the plan page's head line says `· 직접 수행`. Add `--issue '<key>'` only when
   the PL named an existing tracker issue to attach the plan to (for example "EEVEE-77에 붙여서 허브에 올려줘":
   `--issue 'EEVEE-77'`), the key exactly as the PL said it: the records then put each repo share's Task under that
   issue and make no new Story. It prints
   `{"planId":"…","title":"결제 기능","url":"https://<hub>/plans/<id>","already":false,"project":{"id":"…","name":"…"},"direct":false}`,
   with `"trackerIssue":"EEVEE-77"` when it was started with `--issue`.
4. Tell the PL:

   ```text
   허브에 기획을 시작했습니다.
   제목: <title>
   주소: <url>
   프로젝트: <project.name>
   올린 하고 싶은 일:
   <the request, exactly as sent>
   ```

   When it printed `"already":true` (the Hub already has a plan from this same request, also when that plan is
   finished), the first line is `허브에 이미 같은 기획이 있습니다.` in place of `허브에 기획을 시작했습니다.`, and the
   rest as above. That line is also the first line of your reply: say nothing of your own before it (what happened on
   an earlier run, such as a start that gave no answer, comes after the block, if at all). With 직접 수행 (`"direct":true`) the 프로젝트 line ends with ` · 직접 수행`.
   With `"trackerIssue"`, a line `기존 트래커 이슈: <trackerIssue>` follows the 프로젝트 line. Then, for a plan just
   started, say that the PL's Office now splits the work and the first repo's kit session starts by itself, and that
   the PL answers the kit on the plan page, or here ("허브 기획 어떻게 됐어?"). For a plan already there, say that the
   PL sees where it is on its plan page, or here.

The same request sent again (same project, title, text and 직접 수행) answers the first plan with `"already":true` and
makes no second one; after a cancelled plan it starts a new one. So when a start gives no answer (`HUB_UNREACHABLE`, or
the run broke off), run exactly the same command again, with the same title, project, `--direct`, `--issue` and text, and tell
the PL the plan as in step 4 (with `허브에 이미 같은 기획이 있습니다.` when the first run had started it), the block
first in your reply and any word about the run that gave no answer after it. A changed text is a new plan.

## Show the PL's plans ("허브 기획 어떻게 됐어?")

Run `~/.pazmo/bin/pazmo-office team plan status`. It prints `{"plans":[…]}`: the PL's plans in progress (and done ones
whose merge failed), the one changed last first, at most 20. Each plan has `title`, `url`, `project.name`, `direct`,
`macName` (the Mac it was started from, null for the web), `state` (`proposed` while it waits at 나누기 확인 for the
PL's [이대로 시작]; else `splitting`, `running`, `failed` or `done`), `word` (what its board card says: 나누기 대기,
나누기 확인, 시작 대기, kit 대화, 계획 승인 대기, 만들고 확인, 최종 리뷰, 멈춤, 머지 실패 …), `repo` (the repo it is
at, or null) and `waiting`: one entry per repo share that waits on the PL's word, with

- `shareId`, `turn`, `repo`, `stage`;
- `actions`: `send` (the PL may answer the kit), `approve` (계획 승인), `review` (the final review call);
- `messages`: the kit's words of this turn, in order;
- `plan`: `{"path","text","hash"}`, the plan text waiting for 계획 승인, or null;
- `review`: `{"path","text"}`, the final review text, or null.

Tell the PL, for each plan: its title, its address and its state (`word`, with `repo` when there is one). Under each
`waiting` entry, name its repo and show, in full and unchanged (no summary, no shortening, no translation): the kit's
`messages`, the `plan` text when there is one, the `review` text when there is one. Then say what the PL can answer
there: their answer to the kit (`send`); "승인" for this plan (`approve`); "수락", "고쳐서 수락: <고칠 점>" or "방향이
다름: <이유>" (`review`).

A plan at 나누기 확인 (`state` is `proposed`) has no `waiting` entry: it waits for the PL to confirm the repo split
with [이대로 시작] on its plan page, not for a word you can send. A plan started from the web's 새 Story waits there,
and so does one started here whose split names a repo the PL no longer owns. With each such plan, say this line, its
title and address filled in:

```text
<title>: 레포 나누기 제안이 나왔습니다. 기획 화면에서 확인하고 [이대로 시작]을 누르세요. <url>
```

When no plan has a `waiting` entry (also when there is no plan):

- and a plan is at 나누기 확인: those lines come first, in place of `지금 PL의 답을 기다리는 것이 없습니다.`, which you
  do not say then;
- else say `지금 PL의 답을 기다리는 것이 없습니다.` first and in these words, as its own line: not `PL님의`, not
  another ending, not a sentence of your own.

Then the plans as above.

A plan at 멈춤 or 머지 실패 needs the PL on its plan page (다시 시도, 다시 하기): say so with its address. There is no
command for [이대로 시작], 다시 시도 or 다시 하기, and you never do them for the PL.

Keep each shown entry's `shareId`, `turn` and `plan.hash`: the PL's word goes to exactly what you showed.

## Send the PL's answer, 계획 승인 or final review

Only to a `waiting` entry you showed in this conversation and have not sent a word to yet, with its `shareId` and
`turn` as shown, and only the PL's own word to it. Do not run `status` again between the PL's word and sending it: a
turn that moved on is the Hub's to refuse. When the PL's word cannot go to such an entry, see "When the plan moved on"
below.

- Answer (`actions.send`): the PL's words exactly as the PL said them, 1 to 4000 characters: no polishing, no
  translating, nothing added. When the PL asks you to write the answer, show your draft and send it only after the PL
  says to send that text. A question the PL asks you, not the kit, is yours to answer and is not sent.
- 계획 승인 (`actions.approve`), when the PL says "승인" (or plainly approves that plan): with the `plan.hash` of the
  plan text you showed.
- Final review (`actions.review`), the PL's call: "수락" (`accept`, with no text), "고쳐서 수락: <고칠 점>" (`fix`, with
  the 고칠 점 exactly as said) or "방향이 다름: <이유>" (`redirect`, with the 이유 exactly as said).

```sh
~/.pazmo/bin/pazmo-office team plan answer --share <shareId> --turn <turn> --text - <<'PAZMO_TEXT_END'
<the PL's words>
PAZMO_TEXT_END
~/.pazmo/bin/pazmo-office team plan approve --share <shareId> --turn <turn> --hash <plan.hash>
~/.pazmo/bin/pazmo-office team plan review --share <shareId> --turn <turn> --verdict accept
~/.pazmo/bin/pazmo-office team plan review --share <shareId> --turn <turn> --verdict fix --text - <<'PAZMO_TEXT_END'
<the 고칠 점>
PAZMO_TEXT_END
~/.pazmo/bin/pazmo-office team plan review --share <shareId> --turn <turn> --verdict redirect --text - <<'PAZMO_TEXT_END'
<the 이유>
PAZMO_TEXT_END
```

Each prints `{"ok":true,"planId":"…","url":"…"}`: tell the PL `보냈습니다.` with the plan's address. The plan page then
shows the PL's word with `Mac <name>에서`, and the kit session goes on: after 계획 승인 the repo's share builds
(만들고 확인); after 수락 its PR and merge follow as they do from the web.

When it is unclear which entry the PL's word is for (several repos or plans wait), or whether the PL approves, or
which of the three review calls the PL means, ask; never guess.

### When the plan moved on

The plan moved on since you showed it when one of these happens:

- The Hub refused the PL's word with `STALE` or `STATE` (its sentence starts with `그사이 기획이 바뀌었습니다.`): the
  PL answered on the web meanwhile, or the kit's turn moved on. Nothing was recorded.
- You already sent a word to the entry you showed (you told the PL `보냈습니다.` for it): it no longer waits. Do not
  send to it again.
- The PL's word is for a kit question, plan text or final review you have not shown, in a plan you showed (a newer
  one the PL saw on the web, say).

In each case send nothing further. Tell the PL `그사이 기획이 바뀌었습니다.`, run `team plan status` and show the
plans again as above. Say that sentence first and in these words, not an account of your own; you may add that the
PL's word was not recorded. Send nothing to the new turn until the PL says their word to what you now showed; never
send the earlier word to it by itself.

When you showed nothing of that plan in this conversation (the PL speaks of what they saw on the web), run
`team plan status`, show it as above and let the PL answer that. Start with `그사이 기획이 바뀌었습니다.` there only
when nothing in that plan waits for the kind of word the PL said (a "수락" while no final review waits, say).

## 작업 기록

While a member's 작업 기록 is on, their Office records in the team's tracker (Jira, say), under the member's name, the
plans they start and the repo shares their Office takes. Each member has their own switch; each project has a Jira
project key, which says where its records go. These commands act only as the member this Mac is connected as:

```sh
~/.pazmo/bin/pazmo-office tracker on --check
~/.pazmo/bin/pazmo-office tracker off
~/.pazmo/bin/pazmo-office tracker status
~/.pazmo/bin/pazmo-office tracker guide [--project '<project name or id>']
~/.pazmo/bin/pazmo-office tracker projects
~/.pazmo/bin/pazmo-office tracker key --project '<project id>' --key '<key>'
```

What they print for the person is said word for word.

### "작업 기록 켜 줘"

Run `tracker on --check` first, never `tracker on`. It changes nothing and says in `next=` what to do:

- `next=ask`: ask the person the `say=` sentence, word for word, and end your turn there. The answer lets the Office
  use the Jira token of this Mac's Claude Code, so "작업 기록 켜 줘" is not that answer, however it was said. Only when the
  person then says yes ("응"), run the `run=` command exactly as printed, with the Bash tool's timeout at 300000 ms (it
  takes 1 to 2 minutes), and say what it printed. On a no, run nothing and say `나중에 켜려면
  ~/.pazmo/bin/pazmo-office tracker on 을 실행하세요.`
- `next=terminal`: do not run it. Say:

  ```text
  Mac 터미널에서 아래 명령을 실행하세요. 물으면 Enter를 누르고 토큰을 붙여 넣습니다(화면에 보이지 않습니다).
  ~/.pazmo/bin/pazmo-office tracker on
  ```
- `next=on`: there is nothing to ask. Run the `run=` command and say what it printed.
- `next=done`: it is on already; run nothing. Say the `say=` line, or without one `작업 기록이 켜져 있습니다. 토큰은
  Office가 확인하는 중입니다.`

When the `run=` command is refused: `TRACKER_ADDRESS_CHANGED`: say the sentence, run `--check` again and ask anew.
`TRACKER_CLAUDE_NONE`, `TRACKER_TOKEN_REFUSED`: say the sentence; the person runs the command in it. When it broke off
without an answer: `tracker status`.

The Office copies that token once, and it stays in this Mac's Office. Someone who changes the token in Claude Code later
puts the new one in with `tracker login` in their terminal, or with `tracker on` once Jira refuses the old one.

The yes is to one address. When the Hub's admin changes it, the token stays where it is, the person's records stop, and
`tracker status` says `허브의 트래커 주소가 바뀌었습니다. …`: say that sentence. They go on once the person answers for the
new address: when they ask to turn 작업 기록 on or to go on recording, run `--check` as above, which asks again. An
earlier yes does not count, and neither does your own guess that the new address is fine.

### "이 프로젝트 Jira는 ABC로 해 줘"

1. Run `tracker projects`. It prints
   `{"off":null,"projects":[{"id":"…","name":"쿠폰 개편","key":"OLD","check":"확인됨: 쿠폰","may":true,"editors":null}]}`:
   each project's key now (`""` for none), what is known of it, and whether this member may change it. When `off` is a
   sentence, say it and stop.
2. Pick the project: the one the person or this conversation names, or the only one. Else ask which, with the names.
   Never guess it, not from the folder's name either.
3. `may` is false: say its `editors` sentence and stop. Do not ask for a yes and do not try to save.
4. Ask `<project name>의 Jira 프로젝트 키를 ABC로 저장할까요?`, with `지금은 OLD입니다.` when it has a key, and end your
   turn there. Always, also when the request already named both: the key decides where every member's records of that
   project go, and the request is not the yes.
5. Only when the person says yes to that very project and key, run `tracker key` with the project's `id` and the key,
   and say what it printed (`저장했습니다: 쿠폰 개편 → ABC`). On a no, run nothing and say `저장하지 않았습니다.` Another
   project or key in the answer is a new request: ask again.

Whether Jira has that key shows as `check` a few minutes later, when the person's own 작업 기록 is connected. 덧붙일 규칙
stay as they are; they, and an emptied key, are changed on the Hub's 작업 기록 연동 page.

### The rest

- "작업 기록 꺼 줘": run `tracker off` and say what it printed.
- "작업 기록 켜졌어?", or any other question about whether it is on or works: run `tracker status` and say what it
  printed. Turn it on or off only when the person asks for that.
- "작업 기록 안내 글 보여 줘": run `tracker guide`, with `--project '<name>'` when the person named a project or the
  conversation is about one. Show what it printed in full and unchanged: no summary, no translation. With Jira the Hub
  makes that text from the project's key and its 덧붙일 규칙; with 직접 입력 the Hub's admin writes it on the 작업 기록
  연동 page.
- "토큰 넣어 줘", or a tracker token in any other way: never ask for, accept, repeat, store or use a token in this
  conversation, and never run `tracker login` yourself. Say:

  ```text
  토큰은 채팅으로 받지 않습니다. Mac 터미널에서 아래 명령을 실행해 넣으세요(화면에 보이지 않게 입력받습니다).
  ~/.pazmo/bin/pazmo-office tracker login
  ```

  When the person already pasted a token here, do not say it back or use it; add that it is now in this conversation,
  so it is safer to make a new token in the tracker and put that one in with the command.

A refusal prints `{"code":"…","error":"…"}`: say the `error` sentence as it is. Two have more to do: `OFFICE_OFF` as in
Errors, and `TRACKER_PROJECT` (`--project` names no project, or several): run it without `--project`, or `tracker
projects`, and pick from those.

A command that prints `사용법:`, or `ARGUMENT` with `container tracker needs an action`, is older than this guide (it
follows the Office by itself, within minutes while the person is logged in). Do not try others. For "작업 기록 켜 줘" say
the block of `next=terminal`: that command works in every version. For a project's key say `이 Mac의 Office 명령이 아직
프로젝트 키를 바꾸지 못하는 버전입니다. 허브의 작업 기록 연동 페이지에서 바꾸세요.`

## Never

- Send an answer, 계획 승인 or final review call the PL did not say, or change the PL's words.
- Press [이대로 시작], 다시 하기, 다시 시도 or [취소] for the PL; those are the PL's, on the plan page.
- Put a token, password, key, connection detail or personal data in the request.
- Put a suggestion of yours that the PL did not plainly say yes to under 정한 것 or 뺀 것.
- Install the kit or run its `/story` on this Mac for a Hub plan.
- Reach the Hub any other way than this command for these steps.
- Run `team upload` for "허브에 올려줘", also when the Hub cannot start a kit plan.
- Create, change, comment on or log work on a tracker issue (Jira, Notion, Linear, …) for a Hub plan or its repo
  shares yourself, also when this conversation has a tracker tool: the Offices record them (작업 기록), and a record of
  yours would be a second one.
- Ask for, accept or repeat a tracker token, or read one yourself from `~/.claude.json` or anywhere else.
- Run `tracker on --from-claude` before the person said yes to the `next=ask` question, or put another address in it.
- Save a project's key before the person said yes to that project and that key.
- Turn 작업 기록 on or off unasked.

## Errors

Pass on the `error` sentence as it is: it says what is wrong and how to go on. Your own words around it are in the
PL's language (see Talking to the PL). When a start is refused, nothing was made on the Hub.

| Code | What is wrong | What you do |
|---|---|---|
| `FORBIDDEN` | The PL is not an owner of every repo of that project ("프로젝트의 모든 레포 담당자만 새 Story를 만들 수 있습니다."). | Pass the sentence on (it names the projects the PL may start in, if any). |
| `NO_KIT` | The Hub has not got the kit yet ("아직 kit를 받지 못했습니다. …"). | Pass the sentence on; run again only when the PL asks. |
| `PLAN_HUB_OLD` | The Hub does not have this yet ("허브가 아직 Mac에서 기획 시작하기를 모릅니다. …" for a start, "… 기존 트래커 이슈에 붙이기를 모릅니다. …" for a start with `--issue`, "… 기획을 읽고 답하기를 모릅니다. …" for the rest). | Pass the sentence on. For a start, also show the request you wrote, for the PL to paste into the Hub web's **새 Story**. |
| `NOT_YOUR_MAC` | This is not the PL's current Mac: a newer Mac was connected ("이 Mac은 지금 연결된 내 Mac이 아닙니다. …"). | Pass the sentence on: the PL runs it on the Mac connected last. |
| `UPLOAD_LINK` | This Mac is not connected to the Hub, or its connection was ended. | Pass the sentence on: the Hub's install line connects it. |
| `PLAN_PROJECT` | Several projects and no `--project`, or the project named is not on the Hub. | Pick the project or ask once as in step 2, then run again with `--project`. |
| `PLAN_ISSUE` | The existing tracker issue key is not one (`--issue`: letters, digits, `-` and `_`, like `EEVEE-77`). | Pass the sentence on and ask the PL for the key; run again with it, or without `--issue` when the PL says so. |
| `TRACKER_OFF` | The plan cannot attach to an existing issue: the PL's 작업 기록 is off, or the Hub has no tracker MCP server. | Pass the sentence on. Run again only when the PL asks: after "작업 기록 켜 줘", or without `--issue`. |
| `PLAN_TEXT` | The words are empty, too long (64KB of request, 4000 characters of answer or note), not UTF-8, or the file cannot be read. | A request: shorten it (keep what was decided and the open questions) and run again. The PL's words: tell the PL. |
| `ARGUMENT` | An option is missing or wrong. | Fix the command as this guide writes it. |
| `STALE`, `STATE` | The plan moved on (above). | As in "When the plan moved on". |
| `OFFICE_OFF` | The Office container on this Mac is not on, so nothing was sent. | Wait a few minutes and run the same command again; if the Hub's /mac page still shows the Office off, the PL runs the Hub's install line again. |
| `HUB_UNREACHABLE` | The command could not reach the Hub (network, VPN, the Hub is restarting). | A start: the same command again (above). An answer, 계획 승인 or review: run `team plan status`; if the same entry still waits at the same turn, send the same again; if not, give the PL the plan's address to see whether their word is there. |
| `HUB_BAD_RESPONSE` | The Hub answered in a shape the command does not know (the Hub and this Office are different versions). | Wait until the Hub's /mac page shows this Mac's Office at the Hub's version, then run the same command again. |

Any other code comes from the Hub or the network with its own sentence: pass it on.

## `team upload`, run by hand

`team upload` is the earlier way to put work on the Hub: an approved Story in the older story-qa shape and a Task file,
which teammates' Offices build as Office's own Tasks, not as kit sessions. It still works when the PL runs it by hand;
"허브에 올려줘" never runs it. A kit 0.5 Story (what the pazmo-story-to-dev plugin's current `/story` skill writes) is
refused (`UPLOAD_STORY`): such work starts as a kit plan, from this guide or the Hub web's **새 Story**. What follows
is that command's reference: its refusals point here.

```sh
~/.pazmo/bin/pazmo-office team upload --story <Story.md> --tasks <tasks.json> [--project <name or id>]
```

The command takes only a Story in the older story-qa shape, the one earlier versions of the pazmo-story-to-dev plugin
(https://github.com/syjkim0125/pazmo-story-to-dev) wrote: a `# Story: <title>` line, `## MUST` with `- M1. …` lines and
`## QA` with `- Q1 [M1] (script). …` lines (targets `M<n>`, `Unchanged` or `not shown`; method `script`, `agent` or
`person`), every M named by a Q. Once the PL approves, the Story's `Status:` line at the bottom reads `Approved`
(anything may follow it, for example `Status: Approved (2026-11-24, <name>)`); a `Draft` Story is refused. The Hub keys
a Story by its text (the `Status:` lines left out), so a Story changed after its approval goes up as another Story.

It prints `{"storyId":"…","number":8,"opened":true,"already":false}` and the Story is open on the Hub board. Running
the same command again is safe: after a failure it goes on from the step that failed (uploaded → Story bases → open),
and after a success it answers `"already":true` and changes nothing.

### Task file

```json
{ "project": "<프로젝트 이름 또는 id>", "risk": "normal",
  "repos": [{ "name": "app-be", "baseBranch": "main" }],
  "tasks": [{ "id": "be-pay", "repo": "app-be", "title": "…", "spec": "…", "files": ["src/pay.ts"],
              "covers": ["M1", "Q1"], "after": [], "checks": [{ "id": "Q1", "argv": ["npm", "test"], "timeoutMs": 120000 }] }],
  "storyChecks": [{ "repo": "app-be", "checks": [{ "id": "Q1", "argv": ["npm", "test"], "timeoutMs": 300000 }] }] }
```

- `project`: the Hub project's name or id (`--project` overrides it). `risk`: `normal` or `high`, as the PL judged the
  Story; the Hub shows it as written.
- `repos`: every repo a Task or Story check uses, by its Hub name, with the project's base branch for it (the same
  branch the Hub project shows).
- `tasks[].id`: lowercase letters, digits and `-`, at most 40 characters. `title`: one line. `spec`: what to build,
  for the teammate's AI; the command adds a last line `Covers: <covers>`. `files`: 1 to 50 relative paths the Task
  touches (a path ending in `/` is a folder); two Tasks of one repo that touch the same file need an order (`after`).
- `tasks[].covers`: the Story M and Q ids this Task makes true, at least one Q. Across all Tasks every M and every Q
  of the Story must be covered, and each M a Task covers must be checked by one of that Task's own Qs.
- `tasks[].after`: ids of Tasks that must be merged before this one starts. No cycles.
- `tasks[].checks`: 1 to 8 commands, one per Q in `covers` (`id` is that Q); `argv` is the command as a list,
  `timeoutMs` at most 600000.
- `storyChecks`: per repo, the checks that prove the whole Story once every Task is merged; each `id` is a Story Q.
- At most 40 Tasks.

### Its errors

A refusal prints `{"code":"…","error":"…"}` and exits nonzero. Nothing is created on the Hub when a check before the
upload fails.

| Code | What is wrong | Fix |
|---|---|---|
| `UPLOAD_G1` | The Story is not approved: its last `Status:` line does not read `Approved` (it is `Draft`, or there is none). | Get the PL's approval, write `Status: Approved` at the bottom, then run again. |
| `UPLOAD_STORY` | The Story is not a story-qa Story (no `## QA`, or an earlier format's `## Verify` or `Understanding gate` line), has no `# Story:` title, is over 32768 bytes, or breaks the shape (a QA line that is not `- Q<n> [<targets>] (script\|agent\|person). …`, an M no Q names, a Q naming an M that does not exist, duplicate ids). | Fix the Story in the older story-qa shape and get the PL's approval for the new text, then run again. A kit 0.5 Story starts as a kit plan instead. |
| `UPLOAD_TASKS` | The Task file is not JSON or not the shape above: a bad `risk`, a `covers` id the Story does not have, a covered Q without its check or a check whose Q is not covered, a Story check whose id is not a Story Q, an `after` naming no Task, or a graph the Hub refuses (cycle, two Tasks on one file with no order, limits). | Fix the Task file as the message says, then run again. |
| `UPLOAD_COVERAGE` | An M or Q of the Story is in no Task's `covers`, or a Task covers an M that none of its own Qs checks. | Add a Task or put the id in the right Task's `covers` (and its check), then run again. |
| `UPLOAD_REPO` | The project is not on the Hub, a repo is not in the project, its `baseBranch` is not the project's, a Task or Story check uses a repo `repos` does not list, or a Story repo is not on this Mac. | Use the project's repos and base branches. The Office gets the repos the PL owns on the Hub within 5 minutes; if one is still missing, run the Hub's install line again in the Mac's terminal, then run the command again. |
| `UPLOAD_LINK` | This Mac is not connected to the Hub, or its connection was ended. | Run the Hub's install line on this Mac, or run the command on the PL's current Mac. |
| `OFFICE_OFF` | The Office container on this Mac is not on, so nothing was sent. | Wait a few minutes and run the same command again; if the Hub's /mac page still shows the Office off, run the Hub's install line again. |
| `NOT_YOUR_MAC` | The Hub says this is not the PL's current Mac (a newer Mac was connected, or the link was not made by a Mac). | Run the command on the Mac the PL connected last. |
| `NOT_OWNER` | The PL is not an owner of every repo of the project. | Ask a Hub admin to add the PL as owner of those repos. |
| `UPLOAD_CANCELLED` | A Story with this exact text was cancelled on the web. | Change the Story, get the PL's approval for it, then upload it as a new Story. |
| `GIT_FAILED` | Fetching a base branch or pushing `feature/story-<N>/base` failed (network, permission, a branch rule). The Story waits on the Hub as not opened. | Fix the cause and run the same command again; it goes on where it stopped. To give up, cancel the Story on its Hub page. |
| `BASE_EXISTS` | `feature/story-<N>/base` is already on origin at another commit. | Only if that branch holds no team work, a developer deletes it and the command is run again; otherwise cancel the Story on its Hub page. |
| `BASES_CHANGED` | The Hub already keeps another base commit for a repo of this Story. | Run the same command again: it uses the commits the Hub keeps. |
| `STATE` | The Story cannot go on from where it is on the Hub: the same text was put on the Hub another way (not by this command), or the uploaded Story is no longer a draft the command can open. | Open the Story on the Hub and look at its state. To put it up again, change the Story, get the PL's approval for it, then run the command. |
| `HUB_UNREACHABLE` | The command could not reach the Hub (network, VPN, the Hub is restarting). | Check the network and that the Hub page opens, then run the same command again; it goes on where it stopped. |
| `HUB_BAD_RESPONSE` | The Hub answered in a shape the command does not know (the Hub and this Office are different versions). | Wait until the Hub's /mac page shows this Mac's Office at the Hub's version (it changes by itself when no work runs), or ask the admin about the Hub version, then run the same command again. |
