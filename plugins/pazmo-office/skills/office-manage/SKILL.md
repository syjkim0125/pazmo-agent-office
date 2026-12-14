---
name: office-manage
description: Use when the person asks about or manages the Pazmo team Office already installed on this Mac (for example "Office 상태 봐줘", "Office 다시 켜줘" or "이 Mac 연결 해제해줘"), or answers this skill's "진행할까요?" or "Office를 다시 켤까요?". Shows the hub's four setup checks and the Office version, turns the Office on again, or disconnects this Mac from the hub after asking once, through this Mac's own Office command; never any of them unasked.
---

# The Pazmo team Office on this Mac

## What this does

The team Office a hub's install line put on this Mac runs in a container on its own VM. This Mac reaches it with its
Office command `~/.pazmo/bin/pazmo-office`, which follows the hub's version. The launcher
`sh "${CLAUDE_PLUGIN_ROOT}/scripts/office-manage.sh"` runs that command for the three requests below and prints what to
say: the command's own lines and, when it refuses, its sentence. Run it as written here; the folder this conversation
runs in does not matter. Installing the Office, or installing it again, is the office-install skill's.

## Never

- Never turn the Office on again or disconnect this Mac unless the person asks for it in this conversation, and never
  as part of another request: a status changes nothing.
- Never run `~/.pazmo/bin/pazmo-office`, its `uninstall`, `colima`, `docker` or `launchctl` yourself, and never change
  `~/.pazmo` or `~/.claude`.
- Never ask for, accept, repeat or write down a token, a password, a login code or an invite link.
- Never install a plugin (the kit pazmo-story-to-dev included).

## Steps

Say what the launcher printed, as it is: no rows, reasons, fixes or summaries of your own, and nothing after it but
what a step below gives you to ask. Give its lines one by one, each word for word, in its order: never join them into
sentences of your own or change a word, an ending or a particle (the person compares them with the hub's /mac).

1. **"Office 상태 봐줘"** (the Office's state, the setup check, its version): run
   `sh "${CLAUDE_PLUGIN_ROOT}/scripts/office-manage.sh" status`.
   - When it shows `Office 켜짐: 아직` or says the Office is off (꺼져 있습니다), you may ask "Office를 다시 켤까요?".
     Only when the person says yes, go to step 2. On anything else, change nothing.
2. **"Office 다시 켜줘"** (restart the Office, turn it on): run
   `sh "${CLAUDE_PLUGIN_ROOT}/scripts/office-manage.sh" restart`, with the Bash tool's timeout set to 600000 ms: it
   waits for the Office and then for the hub, a few minutes at most.
3. **"이 Mac 연결 해제해줘"** (disconnect this Mac from the hub): first ask, in these words: "이 Mac의 허브 연결과 토큰을
   지웁니다. 진행할까요?" Ask it once, also when the request already said to go ahead, and wait for the answer.
   - The person says yes: run `sh "${CLAUDE_PLUGIN_ROOT}/scripts/office-manage.sh" disconnect`, with the Bash tool's
     timeout set to 600000 ms.
   - Anything else: run nothing, and say "이 Mac 연결을 그대로 두었습니다."
