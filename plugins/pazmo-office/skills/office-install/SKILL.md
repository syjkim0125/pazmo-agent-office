---
name: office-install
description: Use when the person asks to install the Pazmo team Office on this Mac from a team hub (for example "https://<허브> 허브에 Office 설치해줘", "Office 설치해줘" or "이 허브에 Office 다시 설치해줘"), or, once this skill opened the install window, says the window is done or stuck ("끝났어", "다 했어", "멈췄어", "창이 닫혔어") or answers its "다시 시작할까요?". Opens the hub's own install line in a new Terminal window, where the person does the logins, then says from the install's record and the hub's four setup checks what passed, where it stopped and how to fix it.
---

# Install the Pazmo team Office from a team hub

## What this does

A team hub's /mac page gives a one-line install, `curl -fsSL https://<허브>/install.sh | sh`. It installs the hub's
version of the container Office on this Mac in five steps (필요한 프로그램 설치, Office 준비, Claude 로그인, GitHub
로그인, 내 Mac 연결). Three of them are the person's own: a Claude login code, a GitHub one-time code and the address
that allows this Mac. They read a terminal, and they must never pass through this conversation. So the launcher opens a
new Terminal window that runs exactly that line, the person follows it there, and afterwards you read only the install's
own record and the hub's setup checks, through the launcher. Once the install is done, the window may ask whether to
turn 작업 기록 on: the person answers it there, never here.

The launcher is `sh "${CLAUDE_PLUGIN_ROOT}/scripts/office-install.sh"`. Run it as written here; the folder this
conversation runs in does not matter.

## Never

- Never run the install line (`curl … /install.sh | sh`), `install.sh`, `brew`, `colima` or `docker` yourself, and never
  try to read or capture the Terminal window.
- Never ask for, accept, repeat or write down a Claude login code, a GitHub code, the address that allows this Mac, a
  token, a password or an invite link. If the person pastes one here, do not repeat it: say it goes in the Terminal
  window only.
- Never install a plugin (the kit pazmo-story-to-dev included), and never change `~/.claude` or `~/.pazmo`.
- Never start the install again, turn the Office on, disconnect this Mac or remove the Office unless the person asks
  for it in this conversation. A "다시 시작할까요?" waits for the person's yes.

## Steps

Say what the launcher printed, as it is. Give its lines one by one, each word for word, in its order: never join them
into sentences of your own or change a word, an ending, a tense or a particle ("설치합니다" stays "설치합니다"), and add
no sentence of your own before or after them, not even a reminder about the codes (the window says where they go). The
only words of your own are what a step below gives you to ask. The person compares them with the Terminal window and
the hub's /mac.

1. **The address.** Take the hub address the person gave (the /mac sentence is `https://<허브> 허브에 Office
   설치해줘`). Without one, ask: "허브의 /mac 화면에 있는 문장을 그대로 붙여 넣어 주세요." Never guess an address.
2. **Start.** Run `sh "${CLAUDE_PLUGIN_ROOT}/scripts/office-install.sh" launch '<address>'`, the address in single
   quotes as the person gave it. A Mac already connected to that hub is started the same way: the window then runs the
   line as it does on a second run.
   - Exit 0: a new Terminal window is running the install. Say the lines it printed as they are, except the last one,
     `since=<time>`: keep that value for step 3 and do not show it.
   - Exit 3: nothing was started (not an Apple Silicon Mac, no Homebrew, or the address gave no install line). Say what
     it printed, as it is, and stop.
   - Exit 1: the window did not open. Say what it printed, as it is.
3. **The person says the window is done or stuck.** Run `sh "${CLAUDE_PLUGIN_ROOT}/scripts/office-install.sh" status
   --since <time>`, with the `since` value of step 2 (leave `--since <time>` out when this conversation has none, for
   example when the person asks later in a new conversation). Say what it printed, as it is: do not add rows, reasons
   or fixes of your own.
   - It ends with "다시 시작할까요?": wait for the answer. Only when the person says yes, go to step 2 with the same
     address (a new window opens). On anything else, change nothing.
   - It says the install is still at a step: the person may still be in the window. If they say the window closed or
     is gone, ask "다시 시작할까요?" and go on as above.
   - A setup check is 아직 with the install line under it: running the install again fixes it. You may ask "다시
     시작할까요?"; start only on yes.
