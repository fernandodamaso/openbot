import { runBrowserFixture } from "./browser-fixture";

await runBrowserFixture({
  name: "script-mark-error-page",
  title: "script mark",
  cases: { exact: 4 },
  scratch: "script-mark",
});
