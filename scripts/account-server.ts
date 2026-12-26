import { type ChildProcess, spawn } from "node:child_process";
import { createInterface } from "node:readline";

export function startAccountServer(
  server: string,
  args: readonly string[] = [],
  limitMs = 20_000,
): Promise<{ child: ChildProcess; port: number }> {
  const child = spawn(process.execPath, [server, ...args], { stdio: ["ignore", "pipe", "inherit"] });
  return new Promise((resolvePort, reject) => {
    const timer = setTimeout(() => reject(new Error("The account server did not start.")), limitMs);
    child.once("exit", (code) => reject(new Error(`The account server stopped with code ${code}.`)));
    if (!child.stdout) return reject(new Error("The account server has no output."));
    createInterface({ input: child.stdout }).once("line", (line) => {
      clearTimeout(timer);
      const port = Number(JSON.parse(line).port);
      if (!Number.isInteger(port)) return reject(new Error("The account server has no port."));
      resolvePort({ child, port });
    });
  });
}
