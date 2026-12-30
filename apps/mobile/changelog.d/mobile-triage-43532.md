### Fixed

- When a model refuses a chat because its saved history has two results for one tool call (seen with Muse Code), the
  agent now continues your message one time in the new session, with the steps that it already did. Before, the message
  stopped with "Try again" when the agent had already started to work. This needs the new OpenBot version on your
  server.
