### Changed

- Chat preview copies now use a dedicated 6-slot newest-first download queue separate from full file
  downloads, and remaining thumbnail screens now request preview copies instead of full originals.

### Fixed

- Generated images in mobile chats now show preview copies first while keeping full originals for the
  viewer, Share, and Save to Photos.
- Disk-cached preview copies now display immediately before the server reconnects, and preview copy
  queries no longer retain base64 strings in memory after saving to disk.
