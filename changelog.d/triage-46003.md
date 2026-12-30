### Fixed

- The desktop app now comes online with a joined server on a network that opens a direct link and then drops its data.
  It changes to the encrypted relay after 5 seconds with no answer. If the server closes that first try, the next try
  starts with the relay. Before, the app tried the same direct link again and again, and the server stayed offline.
