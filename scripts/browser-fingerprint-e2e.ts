import { runBrowserFixture } from "./browser-fixture";

await runBrowserFixture({
  name: "fingerprint",
  title: "fingerprint",
  cases: { minimum: 21 },
  quickJs: true,
  fingerprint: true,
});
