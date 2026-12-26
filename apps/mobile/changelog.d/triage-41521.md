### Fixed

- A waiting thread or channel message now says that the agent restarts when the running tasks end. Before,
  it only said that it waits for a restart. When another thread of the agent works on a different provider
  account, it now says that it waits for other work of the agent. For this, the server must also be on the
  new version.
