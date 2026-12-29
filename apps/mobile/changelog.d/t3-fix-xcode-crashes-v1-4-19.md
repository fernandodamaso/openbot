### Fixed

- The app closed when you opened OpenBot in CarPlay while it was not open on the iPhone. It now starts
  in the car.
- The app could close during a CarPlay conversation when CarPlay refused to open or close a screen. The
  answers and the voice screen now also open and close in the correct order.
- An error in one screen closed the full app. Now only that screen shows an error, with a Try again
  button, and the support log names the part that failed.
- The app could close when you held a waiting message or a list row on iOS 18 while the row changed.
- On Apple Watch, watchOS could stop OpenBot in the background after the watch restarted.
