### Fixed

- A server that cannot connect when it starts now writes the reason to its log. Before, the server
  stayed offline and the log said nothing about it. The log gets one line for each new reason, and
  one line when the server is online again. The server must be on the new version.
