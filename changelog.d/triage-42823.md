### Fixed

- On Windows, an MCP server that starts `ssh` passes the connection test and can be saved from the chat again. Since
  0.96.6, OpenBot did not give it the `ProgramData` folder, so `ssh` stopped at once with exit code 255. For a server
  that you joined, the server must also be on the new version.
