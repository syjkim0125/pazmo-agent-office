# Story: 설치 한 줄을 다시 실행하면 막혀 있던 담당 레포 맞추기를 바로 다시 한다

## Why
- Today: 켜진 Office가 담당 레포를 더하려다 실패하면(예: 컨테이너에 GitHub 로그인이 없음) 같은 시도를 60분 동안 다시 하지 않는다(`src/team/mac-watch.ts` `RESTART_RETRY_MS`). 원인을 고치려고 설치 한 줄을 다시 실행해도 Office가 켜져 있으면 그 기억(`team/mac-restart.json`)을 지우지 않고, 켜진 Office는 그 기억을 켤 때 한 번만 읽는다. 그래서 고친 뒤에도 최대 1시간 레포가 붙지 않는다(2026-12-10, 팀원 Mac에서 실제로 일어남: GitHub 로그인을 마친 뒤에도 기획의 레포 나누기가 시작되지 않음).
- Outcome: 설치 한 줄(내 Mac 연결)을 다시 실행하면 그 기억을 지우고, 켜진 Office는 확인할 때마다 그 기억을 다시 읽는다. 원인을 고친 뒤 설치 한 줄을 다시 실행하면 다음 확인(5분 안)에 레포를 받아 등록한다.

## What the person will see
- E1. 담당 레포 맞추기가 막혀 "60분 동안 다시 켜지 않습니다"가 나온 컨테이너 Office · 원인을 고치고 `/mac`의 설치 명령을 다시 실행 → 5분 안에 그 레포가 등록되고 `/mac`의 `담당 레포 연결됨`이 통과한다.

---
Size: small
Status: Approved (small, not asked)
Owner: syjkim0125
