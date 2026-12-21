import { runBrowserFixture } from "./browser-fixture";

await runBrowserFixture({ name: "dialogs", title: "dialog", cases: { minimum: 32 }, quickJs: true });
