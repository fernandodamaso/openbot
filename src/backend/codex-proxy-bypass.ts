import type { DynamicRecord } from "@openbot/contracts/runtime-values";
import { getRecord } from "./protocol";

const LOCAL_ADDRESSES = ["127.0.0.1", "localhost", "::1"];
const PROXY_VARIABLES = ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY"];
const IPV4_WILDCARD = /^(\d{1,3}(?:\.\d{1,3}){0,2})(?:\.\*)+$/u;

export function windowsProxyExceptions(registryOutput: string): string[] {
  const enabled = /^[ \t]*ProxyEnable[ \t]+REG_DWORD[ \t]+0x([\da-f]+)/imu.exec(registryOutput)?.[1];
  if (!enabled || Number.parseInt(enabled, 16) === 0) return [];
  const list = /^[ \t]*ProxyOverride[ \t]+REG_(?:EXPAND_)?SZ[ \t]*(.*)$/imu.exec(registryOutput)?.[1] ?? "";
  return list.split(/[;,]/u).flatMap((entry) => {
    const exception = entry.trim();
    if (exception === "" || exception.startsWith("<")) return [];
    const octets = IPV4_WILDCARD.exec(exception)?.[1]?.split(".");
    if (!octets) return [exception.replaceAll("*.", "")];
    return [`${[...octets, "0", "0", "0"].slice(0, 4).join(".")}/${octets.length * 8}`];
  });
}

export function withLocalAddressesDirect(
  env: NodeJS.ProcessEnv,
  windowsExceptions: readonly string[] | undefined,
): void {
  if (!windowsExceptions && !hasProxyVariable(env)) return;
  const own = ownNoProxy(env);
  const exceptions = own ? own.split(",") : (windowsExceptions ?? []);
  if (process.platform === "win32")
    for (const name of Object.keys(env)) if (name.toUpperCase() === "NO_PROXY") delete env[name];
  env.NO_PROXY = [...new Set([...exceptions.map((entry) => entry.trim()).filter(Boolean), ...LOCAL_ADDRESSES])].join(
    ",",
  );
}

export function windowsCommandNoProxy(
  env: NodeJS.ProcessEnv,
  codexConfig: DynamicRecord | null,
): Readonly<Record<string, string>> {
  if (process.platform !== "win32") return {};
  const policy = getRecord(getRecord(codexConfig, "config"), "shell_environment_policy");
  const configured = Object.keys(getRecord(policy, "set") ?? {}).some((name) => name.toUpperCase() === "NO_PROXY");
  return configured ? {} : { NO_PROXY: ownNoProxy(env) };
}

function hasProxyVariable(env: NodeJS.ProcessEnv): boolean {
  return Object.entries(env).some(([name, value]) => PROXY_VARIABLES.includes(name.toUpperCase()) && value?.trim());
}

function ownNoProxy(env: NodeJS.ProcessEnv): string {
  const values = Object.entries(env).filter(([name, value]) => name.toUpperCase() === "NO_PROXY" && value?.trim());
  return (values.find(([name]) => name === "NO_PROXY") ?? values[0])?.[1] ?? "";
}
