import type { NotificationPreference } from "@openbot/contracts/ipc";
import { isBoolean, isDynamicRecord } from "@openbot/contracts/runtime-values";
import { Effect } from "effect";
import { type PreferenceFileFailure, PreferenceStore } from "./preference-file";

interface StoredNotificationPreference extends NotificationPreference {
  permissionRequested: boolean;
}

export class NotificationPreferenceStore {
  readonly #store: PreferenceStore<StoredNotificationPreference>;

  constructor(path: string) {
    this.#store = new PreferenceStore<StoredNotificationPreference>({
      path,
      defaultValue: { desktopNotifications: true, messagePreview: true, permissionRequested: false },
      decode: (parsed) =>
        isDynamicRecord(parsed) && parsed.version === 1 && isBoolean(parsed.desktopNotifications)
          ? {
              desktopNotifications: parsed.desktopNotifications,
              messagePreview: parsed.messagePreview !== false,
              permissionRequested: parsed.permissionRequested === true,
            }
          : null,
    });
  }

  load(): Effect.Effect<void, PreferenceFileFailure> {
    return this.#store.load();
  }

  get(): NotificationPreference {
    const { desktopNotifications, messagePreview } = this.#store.get();
    return { desktopNotifications, messagePreview };
  }

  permissionRequested(): boolean {
    return this.#store.get().permissionRequested;
  }

  readonly set = Effect.fn("NotificationPreference.set")(function* (
    this: NotificationPreferenceStore,
    { desktopNotifications, messagePreview }: NotificationPreference,
  ) {
    yield* this.#store.update((stored) => ({ ...stored, desktopNotifications, messagePreview }));
    return this.get();
  });

  markPermissionRequested(): Effect.Effect<void, PreferenceFileFailure> {
    return this.#store.update((stored) => ({ ...stored, permissionRequested: true })).pipe(Effect.asVoid);
  }
}
