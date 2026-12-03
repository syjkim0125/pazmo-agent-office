# Decisions: container-office-followups

D1. 실행기 확인에서 `ok`가 아닌 답(로그인 거절·네트워크·회사 인증서·한도·결제)은 토큰·회사 인증서·claude가 그대로인 동안 1분 담아 둔다(`NOT_OK_RECHECK_MS`). office-in-container D9의 "거절은 비용이 없어 확인할 때마다 다시 본다"를 바꾼다      Status: accepted
- Chosen: 모든 `ok` 아닌 답을 1분 담아 둠. 토큰이나 인증서 파일이 바뀌면(설치 한 줄을 다시 실행) 바로 다시 확인
- Instead of: 네트워크만 담아 둠(인증서·한도·결제도 최대 90초 걸릴 수 있어 같은 문제); 그대로(30초마다 최대 90초 확인이 이어지고 그동안 다른 확인이 멈춤)
- Because: E3(Office가 claude 확인을 시작하는 횟수가 1분에 한 번 이하)
- You would notice it is wrong if: 문제를 고친 뒤(토큰·인증서 파일은 그대로, 예: 네트워크가 돌아옴) `/mac`의 `실행기 준비됨`이 1분 넘게 더 `아직`이거나, 설치 한 줄을 다시 실행한 뒤에도 1분을 기다림
- To reverse: cheap
- Kept true by: tests/container-runner.test.mjs (createContainerRunnerCheck … D9)

D2. 엔진은 마감을 넘긴 Engineer 실행이라도 supervisor가 프로세스가 닫혔다고 알리면 그 lease를 `unknown`으로 두지 않고 풀며(`released`), handoff를 `DEADLINE_EXCEEDED`로 사람 몫(`human_required`)으로 넘긴다. 늦게 닫힌 실행의 결과는 성공으로 끝났어도 후보로 받지 않는다. 닫혔다는 보고가 없는 실행은 지금처럼 `unknown`으로 칸을 붙든다      Status: accepted
- Chosen: `ExecutionLedger.closedPastDeadline`, `expire(closing)`, `HandoffLedger.finish`의 `late` 분기(Engineer lease만; 리뷰·검증 노드 lease는 그대로). QA(70d22e9)에서 보강: 마감과 supervisor 보고 사이에 lease를 읽는 다른 호출(`list`, 상태 확인)이 먼저 `unknown`으로 바꾼 경우에도, 같은 handle로 닫혔다고 보고되면 `releaseClosedPastDeadline`이 풀고 `DEADLINE_EXCEEDED`로 멈춘다(`src/runners/engineer.ts`가 그 경우에도 `handoffs.finish`를 부름). 낮은 단계의 `ExecutionLedger.finish`는 늦은 보고를 계속 거절한다
- Instead of: Office의 `storyOutcome`에서 `unknown` lease만 보고 멈춤으로 보고(그 lease가 실행 칸을 계속 붙들어, 두 번 넘기면 그 repo 엔진의 Engineer 칸 둘이 다 차서 다음 구현이 `ENGINEER_LIMIT`로 막힘; `src/core/budgets.ts:48` "Unknown leases retain their slots/resources until explicit recovery is built"); 늦은 결과도 받음(마감의 뜻이 흐려짐)
- Existing way: 마감이 지난 lease는 무엇이든 `expire()`가 `unknown`으로 바꾸고 칸을 붙든다. 그 이유는 살아 있을지 모르는 프로세스와 겹쳐 돌지 않게 하기 위함인데, 닫혔다고 보고된 프로세스에는 해당하지 않는다(정상 종료도 같은 보고로 칸을 푼다)
- Because: E5(넘긴 시도는 바로 끝나고 다음 시도, 세 번이면 실패, claim이 풀려 머지와 다음 일을 막지 않음)
- You would notice it is wrong if: 한도를 넘긴 Task가 여전히 `진행 중(구현)`으로 오래 남거나, 두 번 넘긴 뒤 그 repo의 다음 Task가 시작되지 않거나, 한도를 넘긴 실행의 변경이 PR에 들어감
- To reverse: cheap
- Kept true by: tests/handoffs.test.mjs (container-office-followups E5)

D3. Engineer 실행 한 번의 한도는 600초(`ENGINEER_RUN_MS`, `src/runtime/live.ts`)이고, 리뷰 실행은 240초 그대로다. QA는 `PAZMO_QA_ENGINEER_MS`(10000~600000 ms)로 줄일 수 있다. 이 설정은 다른 QA 설정처럼 설치 한 줄이 검사해 Office 컨테이너에 넘기고, Office가 자기가 띄우는 컨테이너에 넘긴다      Status: accepted
- Chosen: 600초(사람이 고른 10분, 엔진의 실행 예약 상한과 같아 예산 코드를 바꾸지 않음), QA 전용 환경 변수
- Instead of: 20~30분(Engineer 세 번만으로 Task 예산 60분이 차서 리뷰가 `TIME_BUDGET`로 거절됨, 예산 코드도 바꿔야 함); QA가 30분 넘게 기다림
- Because: E6, E5(QA가 닿는 방법은 계획의 "QA reaches these states by")
- You would notice it is wrong if: 검증 명령이 많고 오래 걸리는 Task가 세 번째 시도 전에 `TIME_BUDGET`으로 멈춤(Engineer 세 번이 예산 60분 중 30분을 예약함, 전에는 12분), 또는 운영 Office에서 한도가 10분이 아님
- To reverse: cheap
- Kept true by: tests/runner-jobs.test.mjs (container-office-followups E6), tests/qa-settings.test.mjs, tests/hub-installer.test.mjs (D21)

D4. Task 화면에서 실행기 문제로 멈춘 이유의 `내 Mac 화면`은 맡은 팀원에게만 `/mac` 링크다. Story 화면 머리와 `/tasks` Story 줄의 `머지 중`은 Story 보드 카드와 같은 `storyWord`(D33의 승인 기록)로 정한다      Status: accepted
- Chosen: D30의 링크 규칙과 D33의 판단을 그대로 다른 화면에 씀
- Instead of: 모든 사람에게 링크(PL의 `/mac`은 PL 자신의 Mac); 화면마다 따로 판단
- Because: E1, E2
- You would notice it is wrong if: PL이 보는 Task 화면에 `/mac` 링크가 있거나, 승인한 Story가 화면마다 다른 글자로 보임
- To reverse: cheap
- Kept true by: tests/hub-story-pages.test.mjs (container-office-followups E1), tests/hub-board-page.test.mjs (container-office-followups E2)

## Flags
- F1. E5의 마지막 문장 "그 Mac은 claim을 풀어 PL의 머지와 다음 일을 막지 않는다"는 지금 구조와 맞지 않는다. 실패를 허브에 보고한 Task는 팀원이 다시 시도하거나 PL이 풀거나 취소할 때까지 그 팀원의 열린 Task로 남는다(허브: 사람마다 Task 하나, `src/hub/story-store.ts:1103-1165`, 계약 M16; Office: 열린 claim 기록 phase failed, `src/team/office.ts:939` `canRunStory`가 PL의 머지와 새 claim을 막음). 이 브랜치 전에도 실패한 모든 Task가 같다. QA: 세 번 넘긴 Task가 `멈춤(실패)`와 이유를 보인 뒤에도 PL이 그 Task를 취소하자 12초 뒤에야 다음 Task를 가져감.
  - Options: (a) 지금 그대로 두고 E5의 그 문장을 "`멈춤(실패)`로 보이고, 맡은 사람이 다시 시도하거나 PL이 풀면 다음 일로 넘어간다"로 고침(약 4.5시간 대신 약 30분 안에 사람이 알게 되는 것까지가 이번 몫) / (b) 실패한 Task는 그 팀원과 Mac의 열린 일에서 빠지게 바꿈(허브의 사람당 하나 규칙과 Office의 claim 기록, PL 머지 조건을 함께 바꾸는 별도 Story)
  - Blocks: E5의 마지막 문장만. E5의 나머지(바로 다음 시도, 세 번이면 실패와 이유, 칸이 풀림)는 통과.
  - Answer (syjkim0125, 2026-12-03 최종 리뷰 "F1 (a)로 수락"): (a). 계획 E5와 Human decides에 반영.

