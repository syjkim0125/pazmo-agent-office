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

## Flags
