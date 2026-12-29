### Fixed

- When a message in a thread waits because the agent compacts the context of that thread, its row
  in the Threads list now shows "Compacting context". Before, the row and the thread showed
  "Waiting for other work of this agent to finish.", also when no other work of the agent ran.
