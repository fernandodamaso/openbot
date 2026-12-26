import { spawn } from "node:child_process";
import { shellQuote } from "./shell-quote";

export interface Check {
  name: string;
  expected: string;
  actual: string;
  pass: boolean;
}

export interface CommandResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

interface RemoteShellOptions {
  host: string;
  sshOptions: readonly string[];
  folder: string;
  deadlineMs: number;
}

export function remoteShell({ host, sshOptions, folder, deadlineMs }: RemoteShellOptions) {
  const ssh = (script: string, input = "") =>
    new Promise<CommandResult>((resolve, reject) => {
      const child = spawn("ssh", [...sshOptions, host, "bash", "-c", shellQuote(script)], {
        stdio: ["pipe", "pipe", "pipe"],
      });
      let stdout = "";
      let stderr = "";
      const timer = setTimeout(() => child.kill("SIGTERM"), deadlineMs);
      child.stdout.on("data", (chunk: Buffer) => {
        stdout += chunk.toString();
      });
      child.stderr.on("data", (chunk: Buffer) => {
        stderr += chunk.toString();
      });
      child.stdin.on("error", () => undefined);
      child.on("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        resolve({ code, stdout, stderr });
      });
      child.stdin.end(input);
    });
  const sshOk = async (script: string) => {
    const result = await ssh(script);
    if (result.code !== 0) throw new Error(`A remote command failed: ${result.stderr.slice(-500)}`);
    return result.stdout;
  };
  const upload = async (name: string, content: string) => {
    const result = await ssh(`install -d -m 0700 ${folder} && cat >${folder}/${name}`, content);
    if (result.code !== 0) throw new Error(`The upload of ${name} failed: ${result.stderr.slice(-500)}`);
  };
  return { ssh, sshOk, upload };
}
