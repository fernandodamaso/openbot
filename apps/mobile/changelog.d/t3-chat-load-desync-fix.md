### Fixed

- A chat with many unread messages now opens at the first unread message. Before, it could show the newest messages for a moment and then jump back.
- Scrolling down from older unread messages now loads the next messages until the newest one. Before, the chat stopped after about 50 messages.
- The arrow to the newest message now works at once. Before, it could do nothing for many seconds on a server with many agents or a slow connection. It shows progress when it must wait.
- Messages that arrived while the phone was offline now show also when an agent is writing a reply. Before, they could be missing until you opened the chat again.
- A chat that could not load its newest messages now tries again by itself.
- After a reconnect, the open chat loads its new messages first. The server must also be on the new version for the full speed on a slow connection.
