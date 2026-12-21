import assert from "node:assert/strict";
import { join } from "node:path";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { linuxProbeSuite } from "./linux-electron-probe";

interface StorageResult {
  name: string;
  backend: string;
  available: boolean;
  configured: boolean;
}

const results: StorageResult[] = [];
await linuxProbeSuite("password-store", { results }, async (root, start) => {
  async function check(
    name: string,
    desktop: NodeJS.ProcessEnv,
    configured: boolean,
    backend = "gnome_libsecret",
    switches: string[] = [],
  ) {
    const probe = await start({
      profile: join(root, String(results.length)),
      switches,
      environment: {
        DBUS_SESSION_BUS_ADDRESS: `unix:path=${join(root, "no-session-bus")}`,
        KDE_FULL_SESSION: undefined,
        KDE_SESSION_VERSION: undefined,
        GNOME_DESKTOP_SESSION_ID: undefined,
        DESKTOP_SESSION: undefined,
        XDG_CURRENT_DESKTOP: undefined,
        ...desktop,
      },
    });
    const result = await probe.reply;
    assert.equal(await probe.exited, 0, name);
    assert(isDynamicRecord(result), name);
    assert(
      typeof result.backend === "string" &&
        typeof result.configured === "boolean" &&
        typeof result.available === "boolean",
    );
    results.push({ name, backend: result.backend, configured: result.configured, available: result.available });
    assert.deepEqual(result, { backend, configured, available: false }, name);
  }

  await check("No desktop", {}, true);
  for (const name of ["LXQt", "Hyprland", "sway"]) await check(name, { XDG_CURRENT_DESKTOP: name }, true);
  for (const name of ["ubuntu:GNOME", "XFCE"]) await check(name, { XDG_CURRENT_DESKTOP: name }, false);
  await check("Plasma session", { DESKTOP_SESSION: "kde-plasma" }, false, "kwallet");
  await check("Plasma 6", { KDE_SESSION_VERSION: "6", XDG_CURRENT_DESKTOP: "KDE" }, false, "kwallet6");
  await check("Explicit storage", { XDG_CURRENT_DESKTOP: "Hyprland" }, false, "basic_text", ["--password-store=basic"]);
});
