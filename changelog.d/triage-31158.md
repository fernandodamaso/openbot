### Fixed

- When the voice model writes no words for the sound of a video, the agent no longer says that the
  video has no speech. It now says that the model can miss speech in a language that it does not
  know, and where to select another model: in Settings → Voice, or for an agent on a server, in the
  server settings under Speech recognition. The server must also be on the new version.
