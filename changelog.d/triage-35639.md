### Fixed

- When a channel has 32 memories, its agents now make room for a new fact: they remove a memory
  that an agent saved and that is no longer true, or combine two related ones, in the same step as
  the save. They tell you which memories they removed. Agents cannot remove a memory that a person
  saved unless you ask for it. When people saved all 32, the agent tells you that the fact was not
  saved. Update the server too, when your agents run on a joined server.
