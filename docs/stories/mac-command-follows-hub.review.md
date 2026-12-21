# 최종 리뷰: 로그인한 채로 있는 Mac도 허브가 바뀌면 Mac 명령과 로그인 스크립트가 따라 바뀐다

Plan: docs/stories/mac-command-follows-hub.md
열어 보기: `bash qa/mac-command-follows-hub.run.sh --serve` (router-mode 허브, TLS 앞단, 로그인할 준비가 된 시험 홈 하나를 띄웁니다. 로그인 스크립트를 돌리는 방법을 출력하고, 멈추면 정리됩니다. 실제 Office VM과 이 Mac의 `~/.pazmo`는 쓰지 않습니다.)

## 1 의도
- 왜:
  - 허브를 재배포하면 각 Mac의 Office 컨테이너는 스스로 새 버전을 따라간다.
  - 하지만 Mac 쪽 파일 넷은 그대로다: Mac 명령 `~/.pazmo/bin/pazmo-office`, 로그인 스크립트 `~/.pazmo/office-start.sh`, claude 안내 둘.
  - 이 파일들은 로그인 뒤 30분 동안만 새로 놓인다(`src/hub/installer.ts:396` 루프, [결정 D15](mac-upload-starts-kit-plan.decisions.md)).
  - 그래서 며칠씩 로그인한 채로 쓰는 Mac은 다음 로그인까지 옛 명령을 쓴다.
  - 예: 2026-12-18 재배포 뒤 `mac waiting`이 없는 Mac에서는 새 대화 알림(my-turn-on-hub)이 나오지 않는다.
- 결과: 로그인한 채로 있는 Mac도 Office가 새 버전으로 바뀌면 10분 안에 그 파일들이 새 버전이 된다. 누구도 다시 로그인하거나 설치 한 줄을 다시 실행하지 않아도 된다.
- 만든 것: E1 됨 · E2 됨 · E3 됨 · E4 됨 · E5 됨
- 더한 것:
  - `~/.pazmo/office-start.pid`: 지금 보는 실행을 적는 파일(D3).
  - `mac disconnect`·`uninstall`이 이 파일도 지운다.
- 뺀 것: 없음

## 2 해 보기
1. `bash qa/mac-command-follows-hub.run.sh` 실행 (E1–E5) → 마지막에 `Left running: none`, 종료 코드 0, `FAIL` 줄 없음   [ ]
2. `--serve`로 띄운 시험 홈에서 출력된 방법대로 로그인 스크립트를 돌린 뒤, 30분 넘은 시각에 Office 이미지를 바꾼다 (E1) → 10분 안에 `~/.pazmo/office-start.log`에 아래 두 줄이 생긴다   [ ]
   - `Office(<새 이미지>)가 이 Mac에 둘 것을 확인합니다`
   - `Mac 명령 ~/.pazmo/bin/pazmo-office를 Office의 버전으로 바꿨습니다`
3. 같은 시험 홈에서 이미지를 그대로 두고 몇 시간을 흘린다 (E2) → `~/.pazmo/office-start.log`와 `~/.pazmo/mac-files.log`의 줄 수가 그대로다   [ ]

그다음: 실제 Mac에서는 이 브랜치를 머지하고 재배포한 뒤 설치 한 줄을 한 번 다시 실행하고, 로그인한 채로 다음 재배포를 기다려 보세요.

## 3 결정
- D1. 첫 30분 뒤에도 로그아웃할 때까지 계속 봄 (mac-upload-starts-kit-plan D15의 "30분 뒤 멈춤" 대신, 승인됨). 틀렸다면 몇 시간 로그인한 Mac에서 Office가 바뀐 지 10분이 넘었는데 `~/.pazmo/office-start.log`에 새 이미지 줄이 없음. 확인: 해 보기 2번.   유지
- D3. Office를 켜고 보기 시작한 마지막 실행 하나만 봄. 이 실행은 `~/.pazmo/office-start.pid`에 적힘. 더 늦은 실행이 있거나, 스크립트나 기록이 지워지면 다음 차례에 끝남 (실행이 여럿 겹쳐 도는 것 대신). 틀렸다면 한 사용자의 `office-start.sh`가 10분 넘게 둘 이상 보임. 확인: 해 보기 1번(E5).   유지
- D2. 30분 뒤에는 10분 간격으로 봄 (계속 1분 간격이나 1시간 간격 대신). 틀렸다면 Mac 명령이 Office보다 10분 넘게 늦거나, 에너지 사용에 이 스크립트가 보임. 확인: 해 보기 2번.   유지
- 나머지(D4: 이 변경 전 스크립트는 다음 로그인에 새 스크립트로 바뀌고 그다음 로그인부터 계속 봄): docs/stories/mac-command-follows-hub.decisions.md

## 4 근거
- 예시:
  - E1–E5 → `src/hub/installer.ts`의 START_SCRIPT 루프(`office-start.pid` 기록, `sleep 600`, 끝내는 조건)
  - E1, E2 → tests/hub-installer.test.mjs "mac-command-follows-hub E1, E2"와 "mac-command-follows-hub E2"
  - E3 → "mac-command-follows-hub E3"
  - E4, E5 → "mac-command-follows-hub E4, E5"
- QA (local): 아래 표. 결과는 qa-runner 실행(c79f1a6)과, 리뷰 지적을 고친 뒤 `bash qa/mac-command-follows-hub.run.sh` 다시 실행(2539357, 30 PASS, 0 FAIL)에서 왔음.

| 예시 | 실행 | 결과 | 근거 |
|---|---|---|---|
| E1 | script | PASS | 49분 뒤(t=2941) 새 이미지로 바뀜, 599초 뒤(t=3540) 봄. `Office(localhost:5000/pazmo-office:c79f1a6…)가 이 Mac에 둘 것을 확인합니다` 다음 `Mac 명령 ~/.pazmo/bin/pazmo-office를 Office의 버전으로 바꿨습니다`. Mac 명령이 새 버전과 바이트까지 같음. `mac waiting`: 전에는 `사용법: …`(exit 2), 뒤에는 `docker exec pazmo-qa pazmo-office container mac-waiting` 실행 |
| E2 | script | PASS | t=2340–20340(5시간) 동안 600초 간격으로 31번 봄. docker 호출은 상태·이미지 `container inspect`뿐. 첫 30분 뒤 curl 없음(전체에서 로그인 때 한 번). t=1741부터 로그아웃까지 `office-start.log` 6줄, `mac-files.log` 1줄 그대로 |
| E3 | script | PASS | 허브에 닿지 않을 때 `t=3540=7 t=4140=7 t=4740=7 t=5340=0`. `허브가 sha256을 알려 주지 않아 그대로 둡니다`는 그 이미지에 한 번. 허브가 답하자 `…Office의 버전으로 바꿨습니다`. Office가 파일을 못 줄 때 10분마다 다시 물음(t=3540, 4140, 4740, 5340) |
| E4 | script | PASS | VM 꺼짐(t=2341–4141), 컨테이너 멈춤(t=4141–6541): `colima start`, docker `start`/`run`/`rename` 없음. 볼 때마다 `container inspect --format {{.State.Running}} pazmo-qa`뿐 |
| E5 | script | PASS | 진짜 동시 실행: A가 10분 간격으로 보는 중 B 시작 → A가 스스로 끝남(exit 0), 4초 동안 B만 남음. 세 번째 C 시작 → B 끝남(exit 0), C만 남음. C 로그아웃 뒤 남은 실행 없음 |

- 품질: 접근성 위반 해당 없음 · 키보드 해당 없음 · 좁은 화면 해당 없음 · 상태 해당 없음 · 성능 해당 없음 · 코드 건강 바뀐 줄 경고 0 (저장소의 정적 검사는 `npm run typecheck`뿐: 오류 0, 린트 스크립트 없음)
- 테스트: 전체 2645/2647, 새로 깨짐 0 (기준 0), 기준 커밋에서도 실패 0. 건너뜀 1. 실패 1건(`tests/runtime-state.test.mjs` "a start lock whose maker is gone is stale…")은 QA 스크립트와 함께 돌린 부하 때 났고, 따로 다시 돌리면 18/18 통과. 이 브랜치가 바꾸지 않은 파일. 고치기 전 실행은 2646/2647(건너뜀 1, 실패 0)
- 보안: 지적 없음; 스캐너 ran(새 항목 0, complete, 리뷰 지적을 고친 뒤 ec583ed 기준으로 다시 돌려도 0), security-review ran
- 리뷰:
  - 고친 것 2건 (2539357):
    - (1) `mac disconnect` 뒤 설치 한 줄을 다시 실행하면, 돌던 실행이 옛 허브 주소로 로그아웃까지 계속 봤음. 이제 자기를 적었던 실행은 기록이 지워지면 끝남.
    - (3) Office를 켜지 못하고 끝나는 실행이 기록을 가로채 돌던 실행을 멈추게 했음. 이제 Office를 켠 뒤 보기 직전에만 기록함.
  - 사람이 정할 것 1건: 5절.
  - 문서: 남긴 지적에 맞춰 `docs/LOCAL-PREVIEW.md` 문장을 바로잡음.
- QA 스크립트: qa/mac-command-follows-hub.sh, qa/mac-command-follows-hub.run.sh

## 5 사람이 정할 것
- 되돌린 옛 이미지에서 계속 다시 해 보기 (코드 리뷰, 계획 E3과 맞음).
  - 무엇: 허브를 `container mac-command`를 모르는 옛 Office 이미지(12-12 이전)로 되돌리면 그 이미지는 끝내 정해지지 않음. 그러면 로그아웃할 때까지 10분마다 다음 일이 일어남.
    - `docker exec` 두어 번, 안내 확인, 대개 `curl` 한 번
    - `~/.pazmo/office-start.log`에 "…Office에서 받지 못해 그대로 둡니다" 줄 3–4개
  - 전에는 30분 뒤 멈췄음. `mac-files.log`는 이미지마다 한 번만 적힘.
  - 선택지:
    - (a) 그대로 둔다. E3대로 10분마다 다시 해 보고, 문서에 그렇게 적었음.
    - (b) 명령을 모르는 이미지는 그 이미지에서 "정해짐"으로 친다. 이 경우를 다른 실패(일시적으로 못 받음)와 구분해야 함.
  - 막는 것: 없음.

## 6 확인하지 못한 것
- 실제 Mac의 launchd 아래에서 몇 시간 로그인한 채로 둔 경우는 확인하지 못함. QA는 시험 홈과 시험 시계(가짜 sleep)로 확인했음.
  - 머지와 재배포 뒤 사람이 확인해야 함: 설치 한 줄을 한 번 다시 실행하고, 다음 재배포 뒤 `~/.pazmo/office-start.log`를 보면 됨.
- 리뷰 지적을 고친 뒤의 확인 범위: QA 스크립트 다시 실행(30 PASS)과 단위 시험만 했음. qa-runner는 다시 돌리지 않았음(스크립트의 `Needs an agent: none`).
- 실제 Mac의 에너지 사용이나 프로세스 목록에 이 스크립트가 어떻게 보이는지는 확인하지 못함.
- 2026-12-12 이전에 설치한 Mac(계획 O1)은 이 변경이 닿지 않음. 설치 한 줄을 한 번 다시 실행해야 함.

## 7 판단
수락 (2026-12-21, JongKun Kim). 사람이 정할 것은 (a): 되돌린 옛 이미지에서는 E3대로 로그아웃까지 10분마다 다시 해 본다. D1·D2·D3 유지.

---
Status: Accepted
