import { app, safeStorage } from "electron";
import { configureLinuxPasswordStore } from "../src/main/linux-password-store";

const configured = configureLinuxPasswordStore();
void app.whenReady().then(() => {
  const backend = safeStorage.getSelectedStorageBackend();
  const available = safeStorage.isEncryptionAvailable();
  const report = JSON.stringify({ backend, available, configured });
  process.stdout.write(`OPENBOT_PROBE ${report}\n`, () => app.quit());
});
