# Decisions: mac-command-follows-hub

D1. After its first half hour the start script goes on looking every ten minutes until the logout   Status: proposed
- Chosen: the same look as in the first half hour (D15 of mac-upload-starts-kit-plan), 600 seconds apart after the 30th
- Instead of: stopping after half an hour (D15, which set aside "until the next logout" as a process kept for the whole session for a change that comes in minutes); a second LaunchAgent with StartInterval (its plist reaches a Mac only through the install line, not through the files this script puts in place); the plugin's new-conversation hook putting the files in place (only Macs with the plugin, and file writes at the start of a conversation)
- Because: Why — a hub redeploy reaches a Mac's Office in minutes but its Mac command only at the next login, days away for a Mac that stays logged in; approved by JongKun Kim on 2026-12-18 as a departure from D15
- You would notice it is wrong if: a Mac logged in for hours shows no "가 이 Mac에 둘 것을 확인합니다" line for an image its Office changed to more than ten minutes before
- To reverse: cheap (the loop; the next script reaches Macs at their next login)
- Kept true by: tests/hub-installer.test.mjs "mac-command-follows-hub E1, E2"

D2. Ten minutes between looks past the first half hour   Status: proposed
- Chosen: 600 s
- Instead of: one minute (the first half hour's pace, for hours); an hour
- Because: E1 "10분 안에"; the Office itself replaces itself only once idle, so minutes more do not matter, and a look at an unchanged image is one docker inspect over the VM's socket
- You would notice it is wrong if: the Mac command still lags its Office by more than ten minutes, or the start script shows in a Mac's energy use
- To reverse: cheap
- Kept true by: tests/hub-installer.test.mjs "mac-command-follows-hub E2"

D3. One run looks: the last one that started the Office and began its looks, named in ~/.pazmo/office-start.pid; an earlier run that finds another named, or none once it named itself, or its script gone, ends after its next wait   Status: proposed
- Chosen: newest wins, claimed just before the looks (a run that cannot start the Office ends without taking over), checked after each wait; a run that could not write the file does not stop on its absence; one that wrote it stops when it is gone (mac disconnect or uninstall, then the install line again, starts no run: without that the earlier run would look on with the hub it started with)
- Instead of: oldest wins with a liveness check of the named process (a script replaced by a later hub version would keep the earlier one looking); no check (two loops after a launchctl kickstart, each cutting the other's log)
- Because: E5; a later run may be a later version of the script
- You would notice it is wrong if: `ps` shows two office-start.sh runs of one Mac user for more than ten minutes
- To reverse: cheap
- Kept true by: tests/hub-installer.test.mjs "mac-command-follows-hub E4, E5"

D4. Start scripts from before this change get it at their next login (they put the new script in place, which runs from the login after); none is switched over while running   Status: proposed
- Chosen: no exec into the new file
- Instead of: the running script starting the new one once it wrote it (a script that replaced itself would have to hand over its log and its looks mid-run)
- Because: the install line, run again, gives it at once; plan O2
- You would notice it is wrong if: a Mac that logged in twice since the deploy still stops looking after half an hour
- To reverse: cheap
- Kept true by: tests/hub-installer.test.mjs (mac-upload-starts-kit-plan T5: the written script runs from the next login)

## Flags
- 없음
