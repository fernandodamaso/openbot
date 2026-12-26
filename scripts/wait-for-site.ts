import type { ChildProcess } from "node:child_process";

export function waitForSite(child: ChildProcess, address: string, timeoutMs?: number): Promise<void> {
  return new Promise((done, fail) => {
    let output = "";
    const timer =
      timeoutMs === undefined
        ? undefined
        : setTimeout(() => fail(new Error(`The site did not listen in time:\n${output}`)), timeoutMs);
    const read = (chunk: Buffer) => {
      output += chunk.toString();
      if (!output.includes(address)) return;
      clearTimeout(timer);
      done();
    };
    child.stdout?.on("data", read);
    child.stderr?.on("data", read);
    child.once("exit", () => {
      clearTimeout(timer);
      fail(new Error(`The site stopped before it listened:\n${output}`));
    });
  });
}
