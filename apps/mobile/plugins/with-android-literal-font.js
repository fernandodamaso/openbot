const { AndroidConfig, withAndroidStyles } = require("expo/config-plugins");

const TEXT_APPEARANCE = { name: "OpenBotTextAppearance", parent: "TextAppearance.AppCompat.Small" };
const TEXT_VIEW = { name: "OpenBotTextView", parent: "Widget.AppCompat.TextView" };

const STYLE_ITEMS = [
  { parent: TEXT_APPEARANCE, name: "android:fontFamily", value: "sans-serif" },
  { parent: TEXT_VIEW, name: "android:textAppearance", value: `@style/${TEXT_APPEARANCE.name}` },
  {
    parent: AndroidConfig.Styles.getAppThemeGroup(),
    name: "android:textViewStyle",
    value: `@style/${TEXT_VIEW.name}`,
  },
];

/** @type {import('expo/config-plugins').ConfigPlugin} */
module.exports = (config) =>
  withAndroidStyles(config, (mod) => {
    for (const item of STYLE_ITEMS) {
      mod.modResults = AndroidConfig.Styles.assignStylesValue(mod.modResults, { ...item, add: true });
    }
    return mod;
  });
