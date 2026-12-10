# Story: 켜진 컨테이너 Office에 담당 레포가 더해지면 등록까지 끝난다

## Why
- Today: 컨테이너 Office가 켜진 Mac에 담당 레포가 더해지면(옛 방식에서 옮긴 Mac, 관리자가 담당 레포를 더함) Office가 `mac restart`로 자신을 멈추고 레포를 받는다. 그 사이 컨테이너가 꺼진 팀 Office를 다시 켜는데(`src/cli/container.ts` `runContainerOffice`), 그 켜기의 레포 맞추기(`src/team/mac-sync.ts` `syncBeforeUp`)는 다른 맞추기가 진행 중이면 건너뛰고 바로 Office를 켠다. 그래서 받은 레포를 등록할 때 Office가 이미 켜져 있어 `TEAM_RUNNING`으로 거절되고, 같은 실패가 반복되면 60분 동안 다시 하지 않는다(2026-12-09, 관리자 Mac에서 실제로 일어남).
- Outcome: 켜기 전 레포 맞추기는 다른 맞추기가 진행 중이면 그것이 끝날 때까지 기다린 뒤 Office를 켠다. 레포는 등록되고 Office가 그 레포로 켜진다.

## What the person will see
- E1. 컨테이너 Office가 켜진 Mac · 허브에서 그 팀원에게 담당 레포를 더함 → 몇 분 안에 Office 기록(`docker logs`)에 `<repo>: clone했습니다`가 나오고 `팀 Office에 등록하지 못했습니다(TEAM_RUNNING)`는 나오지 않으며, 허브 `/mac`의 `담당 레포 연결됨`이 통과한다.
- E2. (must not happen) 레포 맞추기가 진행 중인데 Office가 켜져, 그 맞추기의 등록이 `TEAM_RUNNING`으로 실패하는 일.

---
Size: small
Status: Approved (small, not asked)
Owner: syjkim0125
