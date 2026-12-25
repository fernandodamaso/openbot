### Fixed

- On Windows, agents that use Computer Use in your own Chrome or Edge now click, scroll and read pages much faster. Before, each click, scroll or hover took 3 seconds or more. For agents on a server, the server must also be on this version.
- On Windows with display scaling, such as 125%, agents that use Computer Use now see the full window of an older app, with no black area, and their clicks land where they aim. Before, a click could hit a different button or tab. For agents on a server, the server must also be on this version.
- On Windows, the Computer Use driver no longer stops when an agent's session ends after a time with no Computer Use work. Before, other agents could lose Computer Use until the driver started again. For agents on a server, the server must also be on this version.

### Changed

- On Linux, an agent cannot click or type in any app while a password or permission window is open. The agent tells you so, and can continue when you close the window. For agents on a server, the server must also be on this version.
