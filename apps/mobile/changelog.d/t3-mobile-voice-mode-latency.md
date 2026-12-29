### Changed

- Voice mode answers sooner. OpenBot sends a finished sentence about 0.3 seconds after you stop
  speaking. Before, it always waited for the full pause from Settings. A sentence that is not
  finished still waits for the full pause.
- The spoken answer starts with its first words. Before, it waited for a complete sentence and the
  start of the next one, and each spoken part started with a short silence.
- When you continue to speak after a short pause, OpenBot adds your last words to the same request.
- Voices of ElevenLabs and of your own voice server start to play while the audio still arrives.
