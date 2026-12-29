const { withMainActivity } = require("expo/config-plugins");
const { mergeContents } = require("@expo/config-plugins/build/utils/generateCode");

const imports = `import android.os.Process
import android.view.MotionEvent
import com.facebook.react.ReactApplication`;

const restartWithoutReactApplication = `    if (application !is ReactApplication) {
      startActivity(
        android.content.Intent(intent)
          .addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK or android.content.Intent.FLAG_ACTIVITY_CLEAR_TASK)
      )
      Process.killProcess(Process.myPid())
      return
    }`;

const touchMembers = `  override fun dispatchTouchEvent(event: MotionEvent): Boolean =
    try {
      super.dispatchTouchEvent(event)
    } catch (error: IndexOutOfBoundsException) {
      if (error.stackTrace.none { it.className == "android.text.Selection" }) throw error
      true
    }`;

/** @param {string} src @param {string} newSrc @param {string} tag @param {RegExp} anchor @param {number} offset */
function merge(src, newSrc, tag, anchor, offset) {
  return mergeContents({ src, newSrc, tag, anchor, offset, comment: "//" }).contents;
}

/** @param {string} contents */
function addActivityGuards(contents) {
  let next = merge(contents, imports, "openbot-activity-guards-imports", /^import android\.os\.Bundle\s*$/, 1);
  next = merge(
    next,
    restartWithoutReactApplication,
    "openbot-activity-guards-create",
    /^\s*override fun onCreate\(savedInstanceState: Bundle\?\) \{\s*$/,
    1,
  );
  return merge(next, touchMembers, "openbot-activity-guards-members", /^class MainActivity\s*:\s*ReactActivity\(\)/, 1);
}

/** @type {import('expo/config-plugins').ConfigPlugin} */
module.exports = (config) =>
  withMainActivity(config, (mod) => {
    if (mod.modResults.language !== "kt") {
      throw new Error("The activity guards require a Kotlin MainActivity.");
    }
    mod.modResults.contents = addActivityGuards(mod.modResults.contents);
    return mod;
  });
