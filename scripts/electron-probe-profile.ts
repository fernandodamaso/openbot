import { app } from "electron";
import { argument } from "./electron-fixture";

export function configureProbeProfile() {
  for (const stream of [process.stdout, process.stderr]) stream.on("error", () => undefined);
  const userDataPath = argument("user-data");
  app.setPath("userData", userDataPath);
  return { argument, userDataPath };
}
