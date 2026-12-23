---
name: pazmo-hub-upload
description: Use when the PL asks to put what this conversation worked out on the team Hub (for example "허브에 올려줘", "직접 수행으로 허브에 올려줘", "EEVEE-77에 붙여서 허브에 올려줘" or "put this on the Hub"), asks how the Hub's kit plans are going (for example "허브 기획 어떻게 됐어?"), answers a kit question, a plan or a final review you showed from the Hub (for example "승인", "수락" or "고쳐서 수락"), or when a team member asks about their 작업 기록 (for example "작업 기록 켜 줘", "작업 기록 켜졌어?", "작업 기록 안내 글 보여 줘", "이 프로젝트 Jira는 ABC로 해 줘" or "토큰 넣어 줘"). Follows the team Hub's own guide for this, which this Mac's Office prints with `~/.pazmo/bin/pazmo-office team upload --guide`, so that every step matches this Mac's Office and the Hub's version.
---

# Kit plans on the team Hub, from this conversation

## What this does

The steps for this request are the team Hub's own guide, the one this Mac's Office prints. The Office follows the Hub's
version and its guide comes with it, while this plugin updates on its own: so this file holds no step of its own, only
how to read that guide (claude-plugin-installs-office D2). The folder this conversation runs in does not matter.

## Steps

1. Run `~/.pazmo/bin/pazmo-office team upload --guide`. Where that file is not on this Mac but `pazmo-office` is (an
   Office that runs on the Mac itself), run `pazmo-office team upload --guide`.
2. It prints the guide: its front matter (`name: pazmo-hub-upload`), then its steps. Follow it from its first heading on,
   for this request and for the rest of this conversation, as if it were this skill: its commands as it writes them, the
   lines it gives you to say, its rules and its table of errors. Where it and this file differ, it is right. When it
   has nothing for this request (an Office from before it, for example no 작업 기록 part), say "이 Mac의 Office
   명령(~/.pazmo/bin/pazmo-office)은 이 요청을 모르는 이전 버전입니다. 허브의 /mac에 있는 문장으로 Office를 다시 설치해
   달라고 하세요." and stop.
3. It refuses with `{"code":"…","error":"…"}` (for example `OFFICE_OFF` while the Office is off): say the `error`
   sentence as it is, and stop. When it fails without one, say "이 Mac의 Office 명령이 허브 안내를 주지 못했습니다.
   허브의 /mac에 있는 문장으로 Office를 다시 설치해 달라고 하세요." and stop.
4. Neither command is on this Mac: say "이 Mac에는 Office 명령(~/.pazmo/bin/pazmo-office)이 없어 허브 안내를 읽지
   못했습니다. 허브의 /mac에 있는 문장으로 Office를 먼저 설치해 달라고 하세요." and stop.

## Never

- Take the steps from anything but what the command printed in this conversation: not from memory, not from another
  copy of the guide.
- Install a plugin (the kit pazmo-story-to-dev included), or run the kit's `/story` on this Mac for a Hub plan.
- Reach the Hub any other way than the commands the guide gives.
- Ask for, accept or repeat a tracker token in this conversation, also when the guide cannot be read, or read one
  from `~/.claude.json`: a token goes in only with `~/.pazmo/bin/pazmo-office tracker login` or `tracker on`, which the
  person runs in their own terminal, or with the command the guide gives after the person's yes.
