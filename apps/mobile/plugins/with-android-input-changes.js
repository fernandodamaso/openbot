const { AndroidConfig, withAndroidManifest } = require("expo/config-plugins");

const KEYBOARD_ARROWS_CHANGE = "navigation";

/** @type {import('expo/config-plugins').ConfigPlugin} */
module.exports = (config) =>
  withAndroidManifest(config, (mod) => {
    const { $: attributes } = AndroidConfig.Manifest.getMainActivityOrThrow(mod.modResults);
    const handled = attributes["android:configChanges"];
    if (!handled) throw new Error("with-android-input-changes: MainActivity has no android:configChanges");
    if (!handled.split("|").includes(KEYBOARD_ARROWS_CHANGE)) {
      attributes["android:configChanges"] = `${handled}|${KEYBOARD_ARROWS_CHANGE}`;
    }
    return mod;
  });
