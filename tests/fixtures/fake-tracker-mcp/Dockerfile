# Fake tracker MCP server (tests/fixtures/fake-tracker-mcp/server.mjs): test and QA equipment for
# docs/stories/tracker-records-kit-plans.md, run the way the Office runs an admin's tracker MCP image:
#
#   docker build -t fake-tracker-mcp tests/fixtures/fake-tracker-mcp
#   docker run -i --rm -e JIRA_PERSONAL_TOKEN=<token> -e FAKE_TRACKER_AUTH_VAR=JIRA_PERSONAL_TOKEN -e ... fake-tracker-mcp
#
# The base is the task sandbox's pinned node image (src/runners/container-verifier.ts IMAGE). The build context is
# this folder only; the repository root's .dockerignore is for the Office image.
FROM node:24.19.0-bookworm-slim@sha256:a9f5f7c91a432850b2a8a7797adf5eadb6c733ceed61167806cee7ea7fbc29df
COPY server.mjs /app/server.mjs
COPY jira.mjs jira-tools.json /app/
USER node
WORKDIR /tmp
ENTRYPOINT ["node", "/app/server.mjs"]
