### Fixed

- On Android, the first share to OpenBot from another app could open the main view without the list of
  agents and channels, and the shared item was lost. This happened when Android had closed OpenBot in the
  background. The list now opens at the first share.
- On Android, a share could open no list after a second OpenBot window closed. It now opens the list.
