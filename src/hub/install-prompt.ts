/** The plugin's two install commands, as `.claude-plugin/marketplace.json` and `plugins/pazmo-office` name them (claude-plugin-installs-office D8). */
export const PLUGIN_ADD = "claude plugin marketplace add syjkim0125/pazmo-agent-office";
export const PLUGIN_INSTALL = "claude plugin install pazmo-office@pazmo-agent-office";

/**
 * What a member pastes into their Mac's Claude Code to install this hub's Office and go on to its checks and 작업 기록
 * (docs/stories/mac-page-one-way.md E5, E8). /mac gives it with the hub's address in it; docs/INSTALL-WITH-CLAUDE.md
 * holds the same words with `<허브 주소>` (a test keeps the two the same).
 *
 * It installs the plugin and then runs the plugin's own launcher from its folder, not the office-install skill: a
 * Claude Code that was open when a plugin was installed does not have its skills yet. The launcher checks the Mac and
 * the hub, opens the Terminal window and reads the install's record, so the logins never pass through the conversation.
 */
export const installPrompt = (hub: string) => `이 Mac에 Pazmo 팀 Office를 설치하고, 설치 확인과 작업 기록 연결까지 이어서 해 주세요.

허브 주소: ${hub}

## 지킬 것
- 비밀번호, 로그인 코드, 토큰, 초대 링크는 채팅으로 묻거나 받지 마세요. 제가 실수로 붙여 넣으면 쓰지도 다시 말하지도 말고, 토큰이면 폐기하고 새로 만들라고 알려 주세요.
- 로그인과 토큰 입력은 제가 터미널 창과 브라우저에서 합니다. 설치 한 줄(curl … | sh)과 tracker login은 직접 실행하지 마세요.
- 허브의 기획 승인이나 수락은 대신 하지 마세요.
- 명령이 출력한 문장은 고치지 말고 그대로 보여 주세요. since= 줄만 빼세요.
- 한 단계가 안 되면 다음으로 넘어가지 마세요. 멈춘 곳과 이유를 말하고, 다시 할지 물어보세요.

## 1. 가입 확인
- 아무것도 실행하기 전에 "초대 링크로 허브에 가입했나요?"라고 묻고 답을 기다리세요.
- 아직이면 관리자에게 초대 링크를 받아 가입한 뒤 다시 붙여 넣으라고 말하고 멈추세요. 가입하지 않으면 이 Mac을 허용할 수 없습니다.

## 2. 플러그인 설치
- 아래 두 줄을 실행하세요.
  ${PLUGIN_ADD}
  ${PLUGIN_INSTALL}
- 이미 있다고 나오면 claude plugin marketplace update pazmo-agent-office 와 claude plugin update pazmo-office@pazmo-agent-office 를 실행하세요.
- claude plugin list --json 에서 id가 pazmo-office@pazmo-agent-office인 항목의 installPath를 찾으세요. 아래에서 <플러그인>은 그 폴더입니다.

## 3. Office 설치
- sh "<플러그인>/scripts/office-install.sh" launch '${hub}' 를 실행하세요. 새 터미널 창에서 설치가 시작됩니다. 마지막 줄의 since= 값은 기억해 두세요.
- 창이 열리지 않으면 출력된 이유를 말하고 멈추세요.
- 창이 열리면 Claude 로그인, 이 Mac 허용, GitHub 로그인을 그 창의 안내대로 하고 "끝났어"라고 말해 달라고 하세요.
- 제가 끝났다고 하면 sh "<플러그인>/scripts/office-install.sh" status --since <기억한 값> 을 실행하세요. "다시 시작할까요?"가 나오면 제가 그렇다고 할 때만 이 단계를 다시 하세요.
- 설치 확인 네 칸이 나오면, 다음 단계로 바로 이어 가더라도 이번 답에 네 칸의 결과를 꼭 넣으세요.

## 4. 담당 레포
- 담당 레포는 허브에서 관리자나 그 레포의 담당자가 정합니다. Office가 허브를 보고 스스로 내려받습니다.
- "담당 레포 연결됨"만 아직이면 1분쯤 간격으로 ~/.pazmo/bin/pazmo-office mac status 를 다시 실행하며 최대 10분 기다리세요. 그래도 아직이면 출력을 보여 주고 멈추세요.
- "담당 레포 연결됨: 통과"는 담당 레포가 하나도 없을 때도 나옵니다. 그래도 설치는 된 것이니 다시 설치하지 말고 5로 가세요.

## 5. 작업 기록
- ~/.pazmo/bin/pazmo-office tracker status 를 실행하세요. "트래커 MCP 서버가 비어 있어"가 나오면 관리자가 아직 트래커(Jira 등)를 연결하지 않은 것입니다. 그렇게 말하고, 작업 기록을 켜지 말고 6으로 가세요.
- 연결돼 있으면 ~/.pazmo/bin/pazmo-office tracker on 을 실행하세요.
- "작업 기록 연결됨: 아직"이면 트래커의 개인 토큰이 필요합니다. 트래커에서 토큰을 만들고(Jira라면 프로필의 Personal Access Tokens), 터미널에서 ~/.pazmo/bin/pazmo-office tracker login 을 실행해 직접 넣으라고 말하세요.
- 제가 넣었다고 하면 tracker status 를 다시 실행하세요. "확인 중"이면 1분쯤 뒤 한 번 더 보세요. "작업 기록 연결됨: <내 아이디>"가 나오면 된 것입니다.

## 6. 마무리
- 설치 확인 네 칸과 작업 기록이 어떻게 됐는지 짧게 정리해 주세요.
- 지금까지 나온 출력에 담당 레포의 이름이 한 번도 없었으면 이 말을 그대로 넣으세요: "허브의 내 Mac 화면에 '담당 레포 없음'이라고 보이면, 관리자에게 허브의 레포 화면에서 담당자로 추가해 달라고 하세요. 다시 설치할 필요는 없습니다."
- Claude Code를 새로 시작하면 "허브에 올려줘", "허브 기획 어떻게 됐어?", "Office 상태 봐줘"를 쓸 수 있다고 알려 주세요.`;
