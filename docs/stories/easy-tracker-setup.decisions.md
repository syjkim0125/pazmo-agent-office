# Decisions: easy-tracker-setup

<!--
D1. <the decision in one line>                               Status: proposed   (later: accepted | changed)
- Chosen: <option>
- Instead of: <option b>; <option c>
- Because: <one line tied to the plan: Why, an E#, or a quality bar>
- You would notice it is wrong if: <something the person can see on the running app>
- To reverse: cheap | costly | one-way
- Kept true by: <test or check name | nothing>
-->

## Decisions

D1. The Hub turns "Jira + address + project key" into the server settings and the guide text an Office already takes   Status: proposed
- Chosen: a preset kept as data on the Hub; the Office receives the same shapes as before
- Instead of: a Jira client of the product's own; new fields every Office has to understand
- Because: E6, E7, H3; an Office that has not followed the Hub's version yet records as before
- You would notice it is wrong if: a Hub with only a key says `이 프로젝트에 기록 안내 글이 없습니다`
- To reverse: cheap (choose 직접 입력)
- Kept true by: tests/hub-tracker.test.mjs

## Flags
