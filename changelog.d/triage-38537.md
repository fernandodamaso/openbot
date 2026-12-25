### Fixed

- A Cursor agent that waits for a background job no longer stops after 5 minutes with "Cursor
  stopped responding". Cursor sends nothing while it waits, so OpenBot now lets a silent Cursor turn
  continue for 30 minutes. On a joined server, the server must also be on the new version.
