import { runBrowserFixture } from "./browser-fixture";

await runBrowserFixture({ name: "empty-response", title: "empty response", cases: { minimum: 5 }, quickJs: true });
