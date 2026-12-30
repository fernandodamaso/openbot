const { cpSync } = require("node:fs");
const { join } = require("node:path");
const { withDangerousMod } = require("expo/config-plugins");

const LAUNCH_PROFILE = join(__dirname, "launch-profile");

/** @type {import('expo/config-plugins').ConfigPlugin} */
module.exports = (config) =>
  withDangerousMod(config, [
    "android",
    (mod) => {
      const target = join(mod.modRequest.platformProjectRoot, "app", "src", "main", "baselineProfiles");
      cpSync(LAUNCH_PROFILE, target, { recursive: true });
      return mod;
    },
  ]);
