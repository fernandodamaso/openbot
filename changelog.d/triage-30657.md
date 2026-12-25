### Fixed

- Stop now works when you change an agent to Workspace only while it works. Before, Stop failed with a message such as "Grok has no process running for this agent", the approval card stayed open, and new messages waited. The same fix applies when another agent stops the agent. When the agent runs on a joined server, that server must also have this version.
