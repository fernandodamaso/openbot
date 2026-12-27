### Fixed

- A voice server with an `http://` address on Tailscale now works on iPhone. Before, Settings > Voice > Voice server showed "OpenBot could not connect", because iOS did not allow the connection. If iOS does not allow an `http://` address, the app now tells you to use `https://`.
