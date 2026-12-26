import { spawn } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const authApiRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "apps", "auth-api");
export const wrangler = join(authApiRoot, "node_modules", ".bin", "wrangler");

export async function runWrangler(args: string[]): Promise<void> {
  await new Promise<void>((resolveProcess, rejectProcess) => {
    const child = spawn(wrangler, args, { cwd: authApiRoot, stdio: "inherit" });
    child.once("error", rejectProcess);
    child.once("exit", (exitCode) => {
      if (exitCode === 0) resolveProcess();
      else rejectProcess(new Error(`Wrangler failed with exit code ${exitCode ?? 1}: ${args.join(" ")}`));
    });
  });
}
