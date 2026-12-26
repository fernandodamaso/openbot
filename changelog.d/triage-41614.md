### Fixed

- When a new version of a provider, such as GitHub Copilot, cannot start on your computer, OpenBot now keeps
  the version that works and does not offer the broken one again. A first setup installs an earlier version
  instead of failing. This occurred with GitHub Copilot 1.0.128 and later on Intel Macs. A joined server must
  be on the new version.
