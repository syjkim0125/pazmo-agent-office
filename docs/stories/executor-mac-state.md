# Story: 이대로 시작 전에 실행 Office의 Mac 상태가 보인다

## Why
- Today: 레포 나누기 확인 화면은 레포마다 "실행 Office: 담당 <이름>"만 보여 줍니다. 그 사람의 Mac이 꺼져 있거나 허브에
  한 번도 연결된 적이 없어도, PL은 [이대로 시작]을 누른 뒤 레포 몫 칸을 보고서야 압니다. 실행 Office는 직접 수행이
  꺼져 있으면 PL이 아닌 담당자 중 이름순 첫 사람이라(D14), PL이 짐작하기 어렵습니다.
- Outcome: 누르기 전에 레포마다 실행 Office의 Mac이 꺼져 있거나 연결돼 있지 않다는 것을 보고, 그대로 시작할지 직접
  수행으로 다시 만들지 고를 수 있습니다.

## What the person will see
- E1. 기획 화면 `/plans/<id>`, 상태 "나누기 확인"(제안됨) · PL이 레포 나누기 칸을 본다 → 실행 Office의 Mac이 허브에
  연결된 적이 없는 레포 칸에 "담당 <이름>의 Mac이 허브에 연결돼 있지 않습니다. 시작하면 연결될 때까지 이 레포 몫은
  기다립니다."가, Mac이 꺼진 레포 칸에 "담당 <이름>의 Mac이 꺼져 있습니다(마지막 확인 <얼마 전>). 시작하면 켜질
  때까지 이 레포 몫은 기다립니다."가 보입니다. 실행 Office가 PL Office면 "담당 <이름>의" 대신 "PL의"입니다. PL이
  아닌 팀원이 보는 읽기 전용 제안 목록에도 같은 줄이 보입니다.
- E2. (must not happen) 실행 Office의 Mac이 켜져 있으면(대기 중이거나 일하는 중) 그 레포 칸에 Mac 줄이 붙지 않고,
  [이대로 시작]은 Mac 상태와 상관없이 지금처럼 눌립니다.
- QA reaches these states by: 빈 데이터 폴더의 허브에서 테스트 팀원·레포·기획을 만들고, 나누기 제안은 PL의 Office
  링크로 허브 API(`kit-split-next`, `kit-split-result`)를 불러 올립니다. Mac 상태는 테스트 팀원의 Mac 연결과
  하트비트로 만듭니다(꺼짐: 마지막 하트비트 뒤 Mac 오프라인 시간이 지남).

---
Size: small
Status: Approved (small, not asked)
Owner: syjkim0125
