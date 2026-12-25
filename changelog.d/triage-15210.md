### Fixed

- A routine run no longer stops in the middle of its plan and then shows as succeeded. When the run ends with open
  steps, OpenBot checks if work is still missing. If it is, the agent goes on, up to 3 times, and you get one complete
  report at the end. If the agent still does not finish, the chat says that it stopped with open steps. This works for
  agents that show a plan, such as Claude and ChatGPT. The server must also be on the new version.
- An agent can now post a longer text to Slack, Discord, Telegram or WhatsApp, up to 20,000 characters. OpenBot splits
  it into several messages. Before, a report with more than 8,000 characters was refused.
