# Epic: 끝난 기획을 완료 칸에 두고, 7일 뒤 보관함으로

## Why
- Today: kit 기획은 수락·머지가 끝나면 보드와 `/me`에서 바로 사라진다(`src/hub/kit-plan-store.ts:219` ON_BOARD: done·cancelled는 머지 실패만 남김). 그래서 PL이 수락한 기획이 머지까지 됐는데도 "사라졌다"고 보인다(2026-12-11 실제 사례). 기획 화면(`/plans/<id>`)은 남아 있지만 찾아갈 길이 없다. 옛 방식 Story는 끝나도 보드의 완료 칸에 남는다(최근 5개, 나머지는 "이전 완료 보기", `src/hub/board-pages.ts:37`).
- Outcome: 끝난 kit 기획이 보드의 완료 칸에서 머지 결과와 함께 보이고, 끝난 지 7일이 지나면 완료 칸에서 빠져 보관함 페이지에서 찾을 수 있다.

## Users
- PL과 팀원: 보드(`/board`)와 내 화면(`/me`)에서 기획과 Story를 본다. 화면 읽기 프로그램과 키보드로 허브를 쓰는 사람, 한국어 화면.

## What the person will see
- E1. 보드(`/board`) · kit 기획의 모든 레포 몫이 수락·머지됨 → 그 프로젝트의 완료 칸에 그 기획 카드가 보인다: 제목(기획 화면 링크), "완료", 레포마다 머지된 PR 링크, PL. 끝난 시각이 최근인 것이 위다.
- E2. 보드 · 끝난 지 7일이 지난 kit 기획 → 완료 칸에 없고, 완료 칸 아래 "보관함 보기(<n>)" 링크가 보관함 페이지로 간다.
- E3. 보관함(`/archive`) · 열기 → 프로젝트마다 끝난 기획이 끝난 날짜 최신순으로 보인다: 제목(기획 화면 링크), 끝난 날짜, PL, 레포마다 머지된 PR 링크. 보관된 것이 없으면 "보관된 기획이 없습니다."가 보인다.
- E4. (edge) 수락된 레포 몫의 머지가 실패한 기획 → 7일이 지나도 지금처럼 기획 중 칸에 "머지 실패"로 남고(F7) 보관함에 가지 않는다.
- E5. (edge) 보드에서 "내 Story만"을 켬 → 완료 칸에도 내가 PL인 kit 기획만 보인다.
- E6. (must not happen) 보관 때문에 기획·kit 대화·최종 리뷰·머지 기록이나 Story·Task 기록이 지워지는 일. 보관함에서 연 기획 화면과 Story 화면은 지금과 같다.
- E7. 보드 · 끝난 지 7일이 지난 옛 방식 Story → 완료 칸에 없고 보관함에 Story 번호·제목(Story 화면 링크)·끝난 날짜·PL로 보인다. 7일 안에 끝난 옛 Story는 지금처럼 완료 칸에 있다. (S1)
- E8. 보관함 · 취소된 kit 기획 → "취소"와 취소한 날짜, 제목(기획 화면 링크), PL로 보인다. 취소된 기획은 보드에는 나오지 않는다. (S2)
- E9. 내 화면(`/me`) · 7일 안에 끝난 내 kit 기획 → "내가 쓰는 Story"에 "완료"로 보이고, 7일이 지나면 빠진다. (S3)
- E10. 기획 화면 · 레포 몫의 최종 리뷰에서 수락 버튼 위 문장 → "수락하면 <레포>의 <기준 브랜치>에 바로 머지됩니다."(예: "수락하면 eevee-be의 main에 바로 머지됩니다.")이고, "다음 레포 몫을 시작합니다"는 없다. (S4)
- QA reaches these states by: 로컬 허브(`docs/qa.md`)에서 시험 Office 대역으로 kit 기획을 수락·머지 상태까지 만들고, 7일 지난 상태는 시험 데이터의 끝난 시각을 과거로 둔 기획으로 만든다.

## Scope
- Smallest reading: 끝난(done) kit 기획을 완료 칸에 7일 동안 두고, 그 뒤 보관함 페이지에 둔다(E1~E6).
- A fuller reading adds:
  - [x] S1. 옛 방식 Story도 같은 규칙: 지금은 완료 칸에 최근 5개, 나머지는 "이전 완료 보기"로 접힘(`src/hub/board-pages.ts:37`, `:377`) → would add: 보드 · 끝난 지 7일 지난 옛 Story는 완료 칸에 없고 보관함에 보인다
  - [x] S2. 취소된 kit 기획도 보관함에: 지금은 취소하면 어디에도 안 보임(`src/hub/kit-plan-store.ts:219`) → would add: 보관함 · 취소된 기획이 "취소"와 취소한 날짜로 보인다
  - [x] S3. 내 화면(`/me`)의 "내가 쓰는 Story"에도 7일 안에 끝난 kit 기획: 지금은 끝나면 빠짐(`src/hub/story-pages.ts` `/me`) → would add: `/me` · 7일 안에 끝난 내 kit 기획이 "완료"로 보인다
  - [x] S4. 수락 버튼 위 문장에 머지 대상 브랜치와 바로 머지된다는 것을 적음: 지금은 "수락하면 이 레포 몫을 머지하고 다음 레포 몫을 시작합니다."뿐이고 어느 브랜치에, GitHub 리뷰 없이 바로 머지된다는 말이 없다(`src/hub/kit-plan-pages.ts:356`; 기준 브랜치는 새 Story 화면의 레포 줄에만 보임, `:172`) → would add: 기획 화면 · 최종 리뷰의 수락 버튼 위 문장이 "수락하면 <레포>의 <기준 브랜치>에 바로 머지됩니다."(예: "수락하면 eevee-be의 main에 바로 머지됩니다.")이다. 다음 레포 몫이 시작된다는 말은 빼고, 그 사실은 다음 레포 칸의 "앞 레포 몫이 수락되면 시작합니다."가 계속 알린다
- Chosen by the owner on 2026-12-11: S1 → E7, S2 → E8, S3 → E9, S4 → E10 ("모두 넣고 승인").
- Out of scope:
  - O1. 기준 브랜치가 main이라 수락하면 PR이 사람 리뷰 없이 main에 머지되는 것: 2026-12-11에 함께 이야기했지만 정하지 않음, 별도.
  - O2. 보관된 기획을 지우거나 되살리기.
- Unchanged:
  - 진행 중인 kit 기획과 기획 중 칸, 머지 실패(F7) 표시와 다시 하기.
  - 기획 화면(`/plans/<id>`)의 내용과 주소.

## Human decides
- 없음.

## Quality bars
| Area | Bar | Checked by | Tag |
|---|---|---|---|
| Accessibility rule scan | 0 violations at WCAG 2.2 A and AA on `/board` (완료 칸에 kit 카드) and `/archive` (목록과 빈 상태) | script | `[quality: a11y-scan]` |
| Keyboard and focus | 보드 완료 칸의 카드 링크, "보관함 보기", 보관함의 링크: every control reachable by Tab; focus visible; Escape: not applicable, no overlay | agent | `[quality: keyboard]` |
| Narrow screen and large text | at 320 px width and 200% text: no horizontal scroll, no clipped text, with a long title and three repo PR links | agent | `[quality: narrow]` |
| Empty, loading and error states | 보관함: 보관된 것 없음 / 있음 (loading: not applicable, the server renders the page in one go; error: not applicable, no input) | agent | `[quality: states]` |
| Code health | no warning from `npm run typecheck` on the lines this branch changed | code-reading check | none |
| Screen reader on the core flow | the person can reach a finished plan from the board and from the archive | person at the final review | none |

## Success after launch
- Primary metric: 끝난 기획이 "사라졌다"는 문의가 다시 나오지 않는다.
- Must not get worse: 보드가 뜨는 시간.
- Events to record: none
- Personal data: none

## Operability
- Release: all at once(허브 배포와 함께).
- Roll back when: 보드나 보관함이 끝난 기획을 잘못 보이면 허브를 이전 버전으로 되돌린다(데이터는 바뀌지 않으므로 그대로 돌아간다).

## Done when
- Every E# passes on the running app, on checks the builder cannot edit
- Every quality bar passes, or is listed as not verified with the reason
- Security review: no confirmed finding open
- Every Human decides item is answered
- The person has done the final review

---
Size: large (S1~S4를 넣어 보통 예시가 7개가 되어 큰 작업으로 올림)
Status: Approved (owner, 2026-12-11, "모두 넣고 승인")
Owner: syjkim0125
