### Changed

- OpenBot now sends one usage event when one of its windows crashes, at most once per start, so we can
  stop a bad update sooner. The event has the kind of crash and no address, path or text.
