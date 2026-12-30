import { runBrowserFixture } from "./browser-fixture";

await runBrowserFixture({ name: "gpu-recovery", title: "GPU recovery", cases: { exact: 11 }, quickJs: true });
