import { runBrowserFixture } from "./browser-fixture";

await runBrowserFixture({ name: "idle-freeze", title: "idle freeze", cases: { minimum: 19 }, quickJs: true });
