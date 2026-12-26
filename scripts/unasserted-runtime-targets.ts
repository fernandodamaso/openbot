const RUNTIME_TARGETS = ["darwin-arm64", "darwin-x64", "linux-x64", "linux-arm64", "win32-x64"];

export function noteUnassertedTargets(): void {
  for (const target of RUNTIME_TARGETS) {
    if (target !== `${process.platform}-${process.arch}`) {
      process.stdout.write(`This host cannot run the ${target} binary, so its version is not asserted.\n`);
    }
  }
}
