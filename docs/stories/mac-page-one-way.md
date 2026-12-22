# Story: 내 Mac 화면은 지금 할 일만 보여 주고, 설치 문서에는 Claude에 붙여 넣을 프롬프트 하나가 있다

## Why
- Today:
  - 허브의 내 Mac 화면(`/mac`)은 Mac이 연결됐는지와 상관없이 설치 한 줄, 7단계 설명, "Claude Code로 설치하기"를 늘 펼쳐 보인다(`src/hub/pages.ts`의 `mac`, `claudeInstall`).
  - 방금 이 Mac을 허용한 사람은 "허용했습니다. 터미널로 돌아가세요" 바로 아래에서 다시 설치하라는 것처럼 보이는 안내를 본다. 이 문구는 설치가 다 끝난 뒤에도 주소에 `approved=1`이 있으면 남는다.
  - 설치부터 작업 기록까지 이어지는 안내 문서가 레포에 없다. `docs/LOCAL-PREVIEW.md`에는 "실제 Mac과 사내 OpenShift 허브로는 돌려 보지 않았으므로, 팀원에게 쓰라고 안내하지 않는다"는 낡은 문장이 있다.
- Outcome:
  - 내 Mac 화면이 상태에 맞는 것만 펼쳐 보인다. 설치 안내는 언제든 찾을 수 있지만 필요 없을 때는 접혀 있다.
  - 팀원은 문서의 프롬프트 하나를 Claude Code에 붙여 넣어 설치, 확인, 작업 기록 켜기까지 이어서 한다. 관리자가 먼저 할 일(초대, 담당 레포, 트래커 연결)도 같은 문서에 있다.

## What the person will see
- E1. 허브 `/mac`, 연결된 Mac이 없는 팀원 · 연다 → 맨 위 "이 Mac 연결"에 설치 한 줄과 [복사]가 지금처럼 보인다. "이 명령이 하는 일"과 "Claude Code로 설치하기"는 제목만 보이게 접혀 있고, 누르면 펼쳐진다.
- E2. 허브 "이 Mac을 허용할까요?" · [이 Mac 허용]을 누른다 → "허용했습니다. 터미널로 돌아가세요", "설치 확인", "내 Mac"이 차례로 보인다. 설치 안내는 맨 아래 "다시 설치하거나 Mac 바꾸기"로 접혀 있다. 터미널이 허용을 받아 가기 전까지 "Mac 연결됨" 칸은 "확인 중: 허용했습니다. Mac 터미널이 이어서 연결하는 중입니다."다.
- E3. 허브 `/mac`(주소에 `approved=1`이 남아 있어도), 설치 확인이 끝난 팀원 · 연다 → "허용했습니다"가 없다. "설치 확인", "내 Mac"이 먼저 보이고, "다시 설치하거나 Mac 바꾸기"는 맨 아래에 접혀 있다. 펼치면 설치 한 줄과 [복사], "이 명령이 하는 일", "Claude Code로 설치하기"가 모두 있다.
- E4. (edge) 허브 `/mac`, 연결된 Mac의 Office가 꺼져 있다 · 연다 → "다시 설치하거나 Mac 바꾸기"가 펼쳐진 채로 보여 설치 한 줄을 바로 복사할 수 있다. 설치 직후 Office가 켜지기를 기다리는 동안("확인 중")에는 접혀 있다. 새로 연결한 Mac은 Office 소식이 한 번도 없으면 15분까지 "확인 중"이고, 그동안 다시 실행하라는 말이 없다. 15분이 지나면 "Office가 꺼져 있습니다"와 펼쳐진 설치 한 줄이 나오고 "허용했습니다"는 사라진다.
- E5. Mac의 Claude Code 새 대화 · `docs/INSTALL-WITH-CLAUDE.md`의 팀원용 프롬프트에 허브 주소를 넣어 붙여 넣는다 → Claude가 다음을 차례로 한다.
  - 초대 링크로 가입했는지 묻는다. 아직이면 초대부터 받으라고 하고 멈춘다.
  - 플러그인을 설치하고 새 터미널 창에서 설치 한 줄을 연다. 로그인은 그 창에서 사람이 한다. "끝났어"라고 하면 설치 확인 네 칸을 말한다.
  - "담당 레포 연결됨"만 아직이면 최대 10분 다시 확인한다. 담당 레포가 없으면 관리자에게 담당자 추가를 부탁하라고 말한다.
  - 허브에 트래커가 연결돼 있으면 작업 기록을 켜고, 토큰은 터미널에서 직접 넣으라고 안내한 뒤 연결됐는지 확인한다. 트래커가 없으면 그렇게 말하고 켜지 않은 채 끝낸다.
- E6. GitHub 레포의 README · "Claude Code로 팀 Office 설치하기"를 누른다 → `docs/INSTALL-WITH-CLAUDE.md`가 열린다. 준비물, 팀원용 프롬프트, 사람이 직접 하는 일, 관리자가 먼저 할 일(레포 등록, 담당 레포를 고른 초대, 트래커 연결 값, 기록 안내 글 프롬프트), 확인하는 법, 자주 막히는 곳이 있다. `docs/LOCAL-PREVIEW.md`의 낡은 문장은 실제로 설치해 본 사실로 바뀌고, 이 문서로 이어진다.
- E7. (must not happen)
  - 프롬프트를 받은 Claude가 비밀번호, 로그인 코드, 토큰을 채팅으로 묻거나 받거나 다시 말하지 않는다.
  - 허브의 기획 승인이나 수락을 대신 하지 않는다.
  - 레포의 문서에 실제 회사 이름이나 사내 주소가 없다. `<허브 주소>`, `https://jira.example.com`처럼 쓴다.
- E8. (S1) 허브 `/mac` · "Claude Code로 설치하기"를 펼치고 [복사]를 누른다 → 허브 주소가 이미 들어 있는, `docs/INSTALL-WITH-CLAUDE.md`와 같은 프롬프트 하나가 복사된다. 플러그인 명령 두 줄과 `<허브> 허브에 Office 설치해줘`의 복사 칸은 없다.
- E9. (S2) 허브 팀원·초대 · 관리자가 초대 링크를 만든다 → "함께 보낼 말"이 "초대 링크로 들어온 뒤 내 Mac 화면의 'Claude Code로 설치하기'에서 프롬프트를 복사해 Claude Code에 붙여 넣으세요."다.
- QA reaches these states by:
  - E1~E4, E8, E9: `docs/qa.md`의 router mode 허브(빈 데이터)에서 시험 팀원을 초대하고, Mac 짝짓기와 상태 보고를 API로 흉내 낸다.
  - E5: 시험 홈에서 실제 `claude -p`에 프롬프트를 주고, 터미널 창과 허브 답은 이미 있는 시험용 대역(`scripts/qa-fake-terminal`)을 쓴다. 실제 Office VM과 회사 허브는 쓰지 않는다.

## Scope
- Smallest reading: 내 Mac 화면은 상태에 따라 접고 펼친다. "Claude Code로 설치하기"의 내용은 지금 그대로 둔다. 설치 프롬프트는 레포 문서에만 둔다.
- A fuller reading adds:
  - [x] S1. (E8) 내 Mac 화면에도 프롬프트: 지금은 플러그인 명령 두 줄과 `<허브> 허브에 Office 설치해줘` 문장을 따로 복사한다(`src/hub/pages.ts:639`) → would add: `/mac`의 "Claude Code로 설치하기" · [복사] → 허브 주소가 이미 들어 있는 같은 프롬프트 하나가 복사된다. 두 복사 칸은 없어진다.
  - [x] S2. (E9) 초대 링크와 함께 보낼 말: 지금은 "초대 링크로 들어온 뒤 Mac의 Claude Code에서 `<허브> 허브에 Office 설치해줘`라고 하면 설치됩니다."이고, 플러그인이 없는 Mac에서는 이 문장만으로 설치가 시작되지 않는다(`src/hub/pages.ts:634`) → would add: 관리자가 초대 링크를 만든 화면 · "함께 보낼 말"을 본다 → "초대 링크로 들어온 뒤 내 Mac 화면의 'Claude Code로 설치하기'에서 프롬프트를 복사해 Claude Code에 붙여 넣으세요."가 나온다. (S1이 있어야 한다)
- Chosen by JongKun Kim on 2026-12-22: S1, S2
- Out of scope:
  - O1. 설치 안내 두 칸을 완전히 없애기: 새 팀원이 설치를 시작하는 곳이고, 연결 해제와 오류 안내가 "허브 /mac의 설치 명령"을 가리킨다.
  - O2. 사내 인증서 허브의 `/mac`: 설치 한 줄이 없어 지금 화면 그대로 둔다.
  - O3. 허브 화면에서 팀별 Jira 프로젝트 키를 칸으로 받기: 지금의 기록 안내 글로 정한다.
  - O4. 회사 값(실제 허브 주소, Jira 주소)이 든 판을 사내 위키에 올리기: 공개 레포 밖의 일이라 따로 정한다.
- Unchanged:
  - 설치 한 줄 `curl -fsSL https://<허브 주소>/install.sh | sh`과 [복사], 7단계 설명의 문장.
  - 설치 확인 칸의 이름과 문장(`Mac 연결됨`, `Office 켜짐`, `실행기 준비됨`, `담당 레포 연결됨`), 모두 통과해야 허브로 들어가는 규칙. 다만 E2와 E4에 적은 "확인 중"은 H2로 바뀐다. 한 번이라도 소식이 온 Mac은 지금처럼 3분 동안 소식이 없으면 꺼짐이다.
  - 내 Mac 표와 [해제], "Mac에서 설치 명령을 다시 실행하면 켜집니다."(E2와 E4의 "확인 중"에는 나오지 않는다)
  - 사내 인증서 허브의 "이 허브는 사내 인증서를 써서 설치 한 줄을 쓸 수 없습니다."
  - 플러그인의 스킬과 `<허브> 허브에 Office 설치해줘`라고 말해 설치하는 방법. 작업 기록의 기본값은 꺼짐이다.

## Human decides
- H1. (외부 연동) 프롬프트가 작업 기록을 묻지 않고 켜는가 → 켠다. 트래커가 연결된 허브에서만이다: JongKun Kim 2026-12-21 "jira설치까지 한 방에 되도록 해줘", 계획에 적은 대로 2026-12-22 승인
- H2. 허용한 뒤 설치가 도는 동안 설치 확인 칸이 무엇을 말하는가 → 허용 직후는 "확인 중: 허용했습니다. Mac 터미널이 이어서 연결하는 중입니다.", 첫 연결 때는 15분까지 "확인 중"이다: JongKun Kim 2026-12-22 최종 리뷰 "고쳐서 수락 (1b, 2b)"

## Quality bars
| Area | Bar | Checked by | Tag |
|---|---|---|---|
| Accessibility rule scan | `/mac`의 E1~E4 상태에서 WCAG 2.2 A·AA 위반 0 | script | `[quality: a11y-scan]` |
| Keyboard and focus | `/mac`에서 접힌 칸과 [복사]에 Tab으로 가고 Enter나 Space로 펼친다. 포커스가 보인다. 닫을 오버레이는 새로 없다 | agent | `[quality: keyboard]` |
| Narrow screen and large text | `/mac`에서 접힌 칸을 펼친 채 320px 폭과 글자 200%에서 가로 스크롤 없음, 잘린 글자 없음 | agent | `[quality: narrow]` |
| Empty, loading and error states | 내 Mac 표: 비면 "연결된 Mac이 없습니다."(지금 그대로). not applicable: 불러오는 상태는 서버가 한 번에 그려 없다 | agent | `[quality: states]` |
| Code health | 이 브랜치가 바꾼 줄에서 저장소의 lint·정적 분석 경고 0 | code-reading check | none |
| Screen reader on the core flow | 화면 낭독기로 접힌 칸을 찾아 펼치고 설치 한 줄을 복사할 수 있다 | person at the final review | none |

## Done when
- Every E# passes on the running app, on checks the builder cannot edit
- Every quality bar passes, or is listed as not verified with the reason
- Security review: no confirmed finding open
- Every Human decides item is answered
- The person has done the final review

---
Size: medium
Status: Approved
Owner: JongKun Kim
