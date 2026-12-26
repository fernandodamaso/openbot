import { createServer } from "node:net";
import { listenOnLoopback } from "./electron-fixture";

export async function freePort(): Promise<number> {
  const server = createServer();
  const port = await listenOnLoopback(server);
  await new Promise<void>((closed) => server.close(() => closed()));
  return port;
}
