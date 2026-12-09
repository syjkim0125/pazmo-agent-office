# Decisions: Office 이미지에 실리는 프로그램의 라이선스 고지

## Decisions

D1. 기반 Node 이미지가 함께 싣는 Yarn 1.22.22를 고지 표에 더하고, npm·corepack은 Node 줄에 Node의 LICENSE가 덮는다고 적는다   Status: proposed
- Chosen: Yarn 줄(BSD-2-Clause, 소스 v1.22.22, `yarn-1.22.22-LICENSE`)을 더하고 라이선스 글을 이미지에 함께 복사한다. Yarn 버전은 docker-node의 bookworm-slim Dockerfile(`YARN_VERSION`)에서 읽었고, 기반 이미지는 digest로 고정돼 있어 그 고정이 바뀔 때만 다시 본다.
- Instead of: Debian 패키지처럼 기반 이미지의 일로 보고 빼기(O1); npm·corepack도 따로 줄을 두기.
- Because: Why("각 프로그램의 버전·라이선스·소스를 찾을 수 있다"). 코드 리뷰가 E3 점검이 기반 이미지의 Yarn을 놓친다고 짚었다. npm·corepack은 Node 배포에 들어 있고 Node의 LICENSE가 그 라이선스를 싣는다.
- You would notice it is wrong if: 기반 이미지를 바꾼 뒤 `yarn --version`이 표의 버전과 다르다.
- To reverse: cheap
- Kept true by: tests/office-image.test.mjs "image-third-party-notices E1, E2, E3"(표와 파일), 이미지 안 `yarn --version`은 점검 없음

D2. 라이선스 글은 저장소 `licenses/office-image/`에 버전이 붙은 이름으로 두고, 그 폴더를 이미지에 그대로 복사한다   Status: proposed
- Chosen: 각 글을 그 버전의 소스(GitHub 태그, Claude Code는 npm 패키지)에서 받아 저장소에 둔다. 테스트가 Dockerfile의 버전과 파일 이름·표를 맞춰 본다.
- Instead of: 이미지 빌드 때마다 내려받기(빌드가 외부 글에 기대고, 리뷰에서 글을 볼 수 없음).
- Because: E2와 S1. 저장소에서 글을 읽고 리뷰할 수 있고, 버전을 올릴 때 테스트가 함께 바꾸게 만든다.
- You would notice it is wrong if: Dockerfile의 버전을 올렸는데 테스트가 통과한다.
- To reverse: cheap
- Kept true by: tests/office-image.test.mjs "image-third-party-notices E1, E2, E3"

## Flags
