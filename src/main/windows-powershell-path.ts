import { win32 } from "node:path";

export function windowsPowerShellPath(): string | null {
  const systemRoot = process.env.SystemRoot || process.env.windir;
  if (!systemRoot || !/^[a-zA-Z]:[\\/]/u.test(systemRoot)) return null;
  return win32.join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
}
