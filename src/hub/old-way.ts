/**
 * The stop of the Hub's own planning engine on a Hub that runs kit plans (hub-story-runs-on-kit H3, E10, D8): the way
 * Office words its own legacy stops (`OLD_FORMAT` in `src/team/plan-gates.ts`, `src/core/legacy-tasks.ts`), a code and
 * one plain line, on the Hub. Plans of the old engine stop as failed with `OLD_PLAN_MESSAGE` (`PlanBoard.stopOldWay`);
 * Stories open when the Hub first ran kit plans hand out no new Task (`StoryBoard.stopOldWay`). Nothing is deleted.
 */
export const OLD_WAY = "OLD_WAY";
/** E10, word for word. */
export const OLD_PLAN_MESSAGE = "옛 방식으로 만든 기획입니다. 취소하고 다시 시작하세요";
export const OLD_STORY_MESSAGE =
  "옛 방식으로 만든 Story입니다. 새 Task를 내주지 않습니다. 이미 가져간 Task는 끝까지 갑니다. 취소하고 새 Story로 다시 시작하세요.";
