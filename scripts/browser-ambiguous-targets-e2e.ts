import { runBrowserFixture } from "./browser-fixture";

await runBrowserFixture({
  name: "ambiguous-targets",
  title: "ambiguous target",
  cases: { minimum: 20 },
  quickJs: true,
});
