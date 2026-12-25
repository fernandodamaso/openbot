### Fixed

- A new thread and its first message are now saved together. Before, a thread tab could keep its
  title without its first message when OpenBot closed while the agent's provider was starting. Now
  no empty thread stays, and the new thread shows when the provider is ready. A joined server must
  also be on this version.
