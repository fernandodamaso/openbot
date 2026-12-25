### Fixed

- In a routine that continues with another agent, the next agent now gets the final report also when the
  first agent writes it later, after a teammate's reply or after Claude's background work. It waits up to
  one hour for that report. Before, the next agent got only a first note such as "I started the check",
  or nothing. For agents on a server, the server must be on the new version.
