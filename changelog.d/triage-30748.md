### Fixed

- When Claude Code has a time limit for tools, a slow video or picture that an agent makes with OpenBot
  credits no longer ends in "Request timed out" with no result. The agent learns that it is being made
  and gets it when it is ready. When the agent tries again after a timeout, OpenBot does not start and
  charge a second one.
