import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { withoutElectronRuntimeFlags } from "./electron-spawn-env";

const require = createRequire(import.meta.url);

export async function buildFontScript(): Promise<string> {
  const fontPath = require.resolve("@fontsource-variable/inter/files/inter-latin-wght-normal.woff2");
  const font = await readFile(fontPath, "base64");
  return `(async () => {
    const face = new FontFace("Inter Variable", "url(data:font/woff2;base64,${font}) format('woff2')", { weight: "100 900" });
    await face.load();
    document.fonts.add(face);
  })()`;
}

interface CardElectronOptions {
  silenceMs: number;
  onLine?: (line: string) => void;
}

export function runCardElectron(binary: string, args: string[], options: CardElectronOptions): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, {
      stdio: ["ignore", "pipe", "inherit"],
      env: withoutElectronRuntimeFlags(process.env),
    });
    let timer: NodeJS.Timeout;
    const waitForProgress = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        child.kill("SIGKILL");
        reject(new Error(`Electron drew nothing for ${options.silenceMs / 1000} seconds.`));
      }, options.silenceMs);
    };
    waitForProgress();
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      waitForProgress();
      for (const line of chunk.split("\n")) if (line.trim()) options.onLine?.(line.trim());
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`Electron exited with code ${code}.`));
    });
  });
}
