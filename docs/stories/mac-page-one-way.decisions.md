# Decisions: mac-page-one-way

D1. The prompt runs the plugin's own launcher (`scripts/office-install.sh launch` / `status`) from its install folder   Status: proposed
- Chosen: the prompt installs the pazmo-office plugin, reads its folder from `claude plugin list --json`, and runs the launcher there
- Instead of: opening Terminal with osascript, as the prompt tried on 2026-12-22 did (a second way to start the same install, without the launcher's checks of the Mac, the hub and Homebrew, and without its record of where it stopped); telling Claude to use the office-install skill (a conversation that was open when the plugin was installed does not have the skill yet)
- Because: E5, E7; the launcher already keeps the logins out of the conversation and says why an install stopped
- You would notice it is wrong if: Claude says it cannot find the plugin's folder, or no new Terminal window opens
- To reverse: cheap (the words of the prompt)
- Kept true by: tests/hub-mac-pages.test.mjs "mac-page-one-way E5, E7"

D2. The prompt's words live in one place, src/hub/install-prompt.ts   Status: proposed
- Chosen: /mac fills in the hub address; docs/INSTALL-WITH-CLAUDE.md holds the same words with `<허브 주소>`, and a test compares the two
- Instead of: /mac reading the doc at run time (the doc would have to go into the hub bundle); two texts kept by hand
- Because: E5, E8
- You would notice it is wrong if: the prompt copied from /mac and the one in the doc differ by more than the address
- To reverse: cheap
- Kept true by: tests/hub-mac-pages.test.mjs "mac-page-one-way E5, E7"

D3. "허용했습니다" follows the state of the install, not only the address   Status: proposed
- Chosen: shown while a Mac this person allowed has not taken its answer (whatever the address), and with `approved=1` after that until the setup check passes or says to run the install line again (its Office off or locked); an allow no Mac took by the end of its code (10 minutes) puts the install line back on top
- Instead of: showing it whenever the address has `approved=1` (it stays there after the install, which is what confused); redirecting to /mac without the query (the words would be gone at the first refresh, while the terminal still waits)
- Because: E2, E3
- You would notice it is wrong if: the words are missing right after [이 Mac 허용], or still there after 설치 확인 완료
- To reverse: cheap (a read of hub_mac_codes; nothing new is stored)
- Kept true by: tests/hub-mac-pages.test.mjs "mac-page-one-way E2, E3"

D4. The install line is also open at the bottom while the Mac's Office is locked   Status: proposed
- Chosen: open for 꺼짐 and for 잠김; folded while the Office starts, works or waits, and while a newly allowed Mac has not taken its answer (E2: the Mac shown is still the old one)
- Instead of: only 꺼짐, the one state E4 names
- Because: E4's reason holds for both: the setup check tells the person to run the line again
- You would notice it is wrong if: the fold is open although running the line again would not help
- To reverse: cheap
- Kept true by: tests/hub-mac-pages.test.mjs "mac-page-one-way E4"

D5. /mac's order and the invite words of claude-plugin-installs-office change (its D10 and D11)   Status: proposed
- Chosen: "Claude Code로 설치하기" is a fold under the install line with the one prompt; "함께 보낼 말" sends the invitee there. The sentence `<허브> 허브에 Office 설치해줘` stays as text, without a 복사, for a Mac that has the plugin
- Instead of: D10's own section with two 복사 boxes; D11's sentence, which does nothing on a Mac without the plugin; dropping the sentence (the plugin's own words send people to it on /mac)
- Because: S1 and S2, chosen by JongKun Kim on 2026-12-22
- You would notice it is wrong if: people with the plugin ask where the sentence went
- To reverse: cheap
- Kept true by: tests/hub-mac-pages.test.mjs "mac-page-one-way E1, E8" and "claude-plugin-installs-office T5"

D6. A refresh keeps the keyboard focus on a fold or a 복사, and the place in the prompt box, on every live hub page   Status: proposed
- Chosen: in the shared refresh script (src/hub/live-script.ts), beside what it already keeps (open folds, focus by id)
- Instead of: only on /mac (a second refresh script); leaving it (every refresh that changed the page dropped the focus to the top of the page and scrolled the prompt box back)
- Because: quality: keyboard; E3, E8
- You would notice it is wrong if: after a refresh the focus is on another fold or button than before
- To reverse: cheap
- Kept true by: tests/hub-live.test.mjs "focus on a fold or a 복사 button and a scrolled box stay across a swap"

D7. Right after the allow the setup check says "확인 중: 허용했습니다. Mac 터미널이 이어서 연결하는 중입니다."   Status: proposed
- Chosen: until the terminal takes the answer (seconds, at most the code's 10 minutes) or another Mac allowed later connects, also in place of an earlier Mac that is off or resting; an earlier Mac that works stays the one shown. `mac status` gives the same rows
- Instead of: "위의 한 줄을 … 실행하고 이 Mac을 허용하세요", which asks for what was just done
- Because: H2 (JongKun Kim, 2026-12-22, 1b); E2
- You would notice it is wrong if: the words stay after the terminal was closed for more than 10 minutes
- To reverse: cheap
- Kept true by: tests/hub-setup.test.mjs "setupRows", tests/hub-mac-pages.test.mjs "mac-page-one-way E2, E4, H2"

D8. A Mac just connected has 15 minutes to its Office's first word before the setup check says the Office is off   Status: proposed
- Chosen: 15 minutes (MAC_STARTING_MS), for every newly connected Mac, not only a person's first; the table's "다시 실행하면 켜집니다" is left out meanwhile. A Mac heard from once is off after 3 minutes, as before
- Instead of: 3 minutes, which a GitHub login or an image download can outlast, so the page asked to run a running install again
- Because: H2 (JongKun Kim, 2026-12-22, 2b); E4
- You would notice it is wrong if: an install that stopped shows "확인 중" on /mac for up to 15 minutes (its Terminal window says so at once)
- To reverse: cheap (one constant)
- Kept true by: tests/hub-mac-pages.test.mjs "mac-page-one-way E2, E4, H2"

## Flags
- A /mac left open keeps a fold open once it was open (the page's existing refresh): after an Office that was off comes back, the install line stays open until the page is loaded again.
- The other way round, a fold the page opened (Office off or locked) and the person closed opens again at the next refresh that changes the page.
- 1b and 2b of the final review are answered: H2 in the plan, D7 and D8.
- A connected Mac that reported in but lacks its Claude login still shows "허용했습니다. 터미널로 돌아가세요" (with `approved=1`) above the row that says to run the install line again and gives it. The plan does not say what should happen here.
- While the setup check says "확인 중" for a new Mac, the 내 Mac table still says "꺼짐 / 아직 없음" (the table is Unchanged).
- docs/LOCAL-PREVIEW.md has the same old sentence ("팀원에게 쓰라고 안내하지 않는다") in 팀원 웹 too; only the one in 이 Mac 연결 was replaced.
- The prompt with the launcher has not installed on a real Mac yet; the install on 2026-12-22 used the earlier osascript wording. Its 작업 기록 steps have not run against a real tracker.
