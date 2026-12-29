import { supportLog, supportLogValue } from "./support-log";

const STACK_COMPONENTS = 10;
const STACK_LINE = /^\s*(?:at|in) (?<name>[^\s(]+)(?: \(.*?(?<position>:\d+:\d+)\))?/u;

function componentPath(error: unknown): string {
  if (!(error instanceof Error) || !("componentStack" in error) || typeof error.componentStack !== "string") return "";
  const components = error.componentStack.split("\n").flatMap((line) => {
    const groups = STACK_LINE.exec(line)?.groups;
    return groups?.name ? [`${groups.name}${groups.position ?? ""}`] : [];
  });
  return components.length > 0 ? `, in ${components.slice(0, STACK_COMPONENTS).join(" < ")}` : "";
}

export function logScreenError(error: unknown): void {
  supportLog.add("error", "app", `Screen error: ${supportLogValue(error)}${componentPath(error)}`);
}
