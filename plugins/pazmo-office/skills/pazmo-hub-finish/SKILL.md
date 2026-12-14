---
name: pazmo-hub-finish
description: Use when the PL asks to approve a finished Story's result on the team Hub and merge it (for example "Story 7 결과 승인해줘", "main에 머지해줘" or "finish story 7"). Follows the team Hub's own guide for this, which this Mac's Office prints with `~/.pazmo/bin/pazmo-office team finish --guide`, so that every step matches this Mac's Office and the Hub's version.
---

# Approve a Story's result and merge it (team Hub)

## What this does

The steps for this request are the team Hub's own guide, the one this Mac's Office prints. The Office follows the Hub's
version and its guide comes with it, while this plugin updates on its own: so this file holds no step of its own, only
how to read that guide (claude-plugin-installs-office D2). The folder this conversation runs in does not matter.

## Steps

1. Run `~/.pazmo/bin/pazmo-office team finish --guide`. Where that file is not on this Mac but `pazmo-office` is (an
   Office that runs on the Mac itself), run `pazmo-office team finish --guide`.
2. It prints the guide: its front matter (`name: pazmo-hub-finish`), then its steps. Follow it from its first heading on,
   for this request and for the rest of this conversation, as if it were this skill: its commands as it writes them, the
   lines it gives you to say, its rules and its table of errors. Where it and this file differ, it is right. Nothing is
   approved until the PL says yes to you, as it says.
3. It refuses with `{"code":"…","error":"…"}` (for example `OFFICE_OFF` while the Office is off): say the `error`
   sentence as it is, and stop. When it fails without one, say "이 Mac의 Office 명령이 허브 안내를 주지 못했습니다.
   허브의 /mac에 있는 문장으로 Office를 다시 설치해 달라고 하세요." and stop.
4. Neither command is on this Mac: say "이 Mac에는 Office 명령(~/.pazmo/bin/pazmo-office)이 없어 허브 안내를 읽지
   못했습니다. 허브의 /mac에 있는 문장으로 Office를 먼저 설치해 달라고 하세요." and stop.

## Never

- Take the steps from anything but what the command printed in this conversation: not from memory, not from another
  copy of the guide.
- Approve, or write the approval record, without the PL's own yes in this conversation.
- Reach the Hub any other way than the commands the guide gives.
