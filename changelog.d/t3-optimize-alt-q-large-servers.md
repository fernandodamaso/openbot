### Fixed

- Opening and sending a screen question with Alt+Q on Windows is now much faster. Before, Windows created a new window
  on every press, captured all monitors through Chromium, waited for hover-target scanning before showing the overlay,
  and encoded a PNG preview thumbnail before starting the upload.
- Large servers with many agents, channels, and threads now load with less lag. Before, selecting a server also
  downloaded Workflows and CRM records, saved the workspace cache to storage on every partial update, ran four
  sequential requests to list agent threads, and mounted all sidebar row menus and collapsed thread lists up front.
- Windows no longer runs continuous idle keyboard scans for Wisper or creates a new WebGL context each time a helper
  window opens. Before, idle Wisper polled all Windows keys every 15 ms and each helper window re-probed GPU rendering.
