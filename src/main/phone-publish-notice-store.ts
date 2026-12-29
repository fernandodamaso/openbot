import { isDynamicRecord, isString } from "@openbot/contracts/runtime-values";
import { PreferenceStore } from "./preference-file";

export const PHONE_PUBLISH_NOTICE_FILE = "openbot-phone-publish-notice-v1.json";

export type PhonePublishNoticeStore = PreferenceStore<{ accountIds: string[] }>;

export function createPhonePublishNoticeStore(path: string): PhonePublishNoticeStore {
  return new PreferenceStore({
    path,
    defaultValue: { accountIds: [] },
    decode: (parsed) =>
      isDynamicRecord(parsed) &&
      parsed.version === 1 &&
      Array.isArray(parsed.accountIds) &&
      parsed.accountIds.every(isString)
        ? { accountIds: parsed.accountIds }
        : null,
  });
}
