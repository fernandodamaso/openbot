### Changed

- When an agent saves a workflow with a GitHub trigger, it now learns when GitHub is not connected, when
  OpenBot cannot see a repository, or when a repository sends no events. It can then tell you what to
  click. Before, the agent could say that the workflow was ready, but the workflow did not start. On a
  joined server, the server must also be on the new version.
