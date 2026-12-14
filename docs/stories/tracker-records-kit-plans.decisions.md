# Decisions: tracker-records-kit-plans

<!--
Entry format:
D1. <the decision in one line>                               Status: proposed   <!-- later: accepted | changed -->
- Chosen: <option>
- Instead of: <option b>; <option c>
- Because: <one line tied to the plan: Why, an E#, or a quality bar>
- You would notice it is wrong if: <something the person can see on the running app>
- To reverse: cheap | costly | one-way
- Kept true by: <test or check name | nothing>
-->

## Decisions

D1. Office role runs normally load only the Office's own MCP bridge; the recording run loads the hub's tracker MCP server as its only MCP server     Status: proposed
- Chosen: a separate short claude run per record with a strict MCP config holding only the tracker MCP, outside any kit session.
- Instead of: Office code calling one tracker's REST API (couples the product to Jira); the kit session's claude recording through MCP (token in the sandbox, absent at take and merge).
- Because: the plan's Why (no coupling to one tracker) and E9 (no token in the kit session). The existing way is `src/runners/claude-profile.ts:45` (`--strict-mcp-config` with the Office bridge only); the recording run keeps strict config but names the tracker server.
- You would notice it is wrong if: a record names a field or tracker the guide did not ask for, or a kit session's init lists an MCP server.
- To reverse: costly
- Kept true by: nothing yet

D2. The Office runs a container image the hub admin chose, beside itself, for the tracker MCP server     Status: proposed
- Chosen: the admin's image (pinned by digest) or a URL; started only for a record or a token check, removed after.
- Instead of: carrying tracker MCP servers in the Office image (couples the image to trackers, needs a release per tracker).
- Because: the plan's Why and H7 (only the admin chooses the server). The existing way runs only images fixed in code (the Office image and the sandbox image, `src/runners/container-verifier.ts`).
- You would notice it is wrong if: a member can change which server runs with their token, or a tracker change needs a new Office image.
- To reverse: costly
- Kept true by: nothing yet

D3. The 트래커 MCP 서버 field takes only an image pinned by sha256 digest or an https:// address without user info, `?` or `#`; an image needs a 토큰을 넘길 이름 (an environment variable name), an address may leave it empty (the token goes in `Authorization`) or name a header     Status: proposed
- Chosen: refuse anything else on [저장] with the reason, keeping what was typed.
- Instead of: any image tag or URL (a moving tag changes the code that holds members' tokens; http or a query can carry or leak a token); a separate field for the header name.
- Because: D2 (pinned image), E1's placeholder for 토큰을 넘길 이름, and E9 (no token on the Hub or on the wire in clear).
- You would notice it is wrong if: an admin cannot enter the server the team really uses (for example one that needs a query parameter).
- To reverse: cheap
- Kept true by: tests/hub-tracker.test.mjs "what the fields refuse"

D4. 서버 설정 refuses a line whose name looks secret (TOKEN, SECRET, PASSWORD, PASSWD, API_KEY, PRIVATE_KEY, CREDENTIAL) or equals the 토큰을 넘길 이름     Status: proposed
- Chosen: a name check on [저장], with "토큰·비밀번호는 허브에 넣지 말고 각자 Mac에서 넣습니다."
- Instead of: no check (an admin could paste their own token into the Hub's database); guessing secrets from values.
- Because: E9 (a token never on the Hub, screen or DB) and H8.
- You would notice it is wrong if: a tracker MCP server needs a non-secret setting whose name contains one of those words.
- To reverse: cheap
- Kept true by: tests/hub-tracker.test.mjs "what the fields refuse"

D5. The 작업 기록 연동 page is `/tracker`, linked from the 팀 page's 더 보기 for every member; one [저장] saves the team fields and every project's 기록 안내 글 together; the Hub keeps `hub_tracker_events` (작업 기록 켜짐/꺼짐 per member, 팀 설정 저장 by whom) and shows the switch's last change and the last save     Status: proposed
- Chosen: one page and one form; the events in their own table that later tasks add their kinds to (토큰 통함/안 통함).
- Instead of: a page per project for the guides; a link in the header menu; no stored events.
- Because: E1 (one [저장], 내 설정 on the same page) and the plan's Events to record (작업 기록 켜짐/꺼짐).
- You would notice it is wrong if: a member cannot find the page from the 팀 page, or an admin's save of one guide undoes another admin's guide saved meanwhile (the last save wins).
- To reverse: cheap
- Kept true by: tests/hub-tracker.test.mjs

## Flags
