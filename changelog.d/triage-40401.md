### Fixed

- A message to a Gemini agent no longer fails after a short problem at Google with "Gemini could not load its
  models. Send your message again." OpenBot now tries again for about 20 seconds before it gives up. When
  Google refuses the account, the message now says so at once. An agent on a server gets this when the server
  is also on this version.
