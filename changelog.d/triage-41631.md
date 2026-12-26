### Fixed

- When an agent tests a game or an animated app in App Studio, the app now runs at its normal speed. Before,
  it could run at about one frame per second, so a game that worked looked slow or broken to the agent,
  and a longer test could fail with "The game did not finish testing in 45 seconds".
