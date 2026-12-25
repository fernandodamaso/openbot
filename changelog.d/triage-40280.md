### Fixed

- A routine no longer stays stuck on a run that already ended. When OpenBot could not save the end of a run, for example because another program locked its database for some seconds or the disk was full, the run stayed "Running" and OpenBot skipped each later run until it restarted. OpenBot now tries to save the end again until it works. The stuck run then shows as interrupted or failed, and the next run starts on time. This also applies to threads and channels. On a joined server, the server must also be on this version.
