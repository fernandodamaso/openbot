### Fixed

- The context size of a Claude agent changes again while the agent works. After a pause of some minutes, it kept the
  size from the end of the last reply until the new reply ended, also when Claude compacted the context. The server
  must also be on the new OpenBot version.
