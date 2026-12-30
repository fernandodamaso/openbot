### Added

- Talk with your agents and channels from Apple Watch and Wear OS. Tap **Talk** on an agent or a
  channel and speak. You hear the reply on the watch, in the reply voice that you chose in Settings >
  Voice, or with GPT live voice or Gemini live voice when it is on. The phone must be near the watch.
  The spoken words show above the agent, and a light around the edge of the screen follows both voices.
- Gemini live voice on the phone. Turn it on in Settings > Voice. It uses the Gemini API key of the
  server. A server with no key uses the voice of the phone.

### Fixed

- The voice of the phone reads a reply without stops. Before, it could stop for some seconds after the first words,
  and it made a long pause in the middle of a sentence. This is also better on the watch and in read aloud.
- The Apple Watch and Wear OS apps no longer say that the phone is not reachable when they work without it.
  When the data is old, they say if the watch has no connection or if your servers are offline.
