import {
  isStudioExploreRecordRemixResult,
  parseStudioExploreListInput,
  parseStudioExploreRecordRemixInput,
  readStudioExploreList,
  type StudioExploreListInput,
  type StudioExploreListResult,
  type StudioExploreRecordRemixInput,
  type StudioExploreRecordRemixResult,
  studioExploreListPath,
  studioExploreRemixPath,
} from "@openbot/contracts/studio-explore";
import { sourceText } from "@openbot/i18n/source";

export interface StudioExploreCatalog {
  list: (input?: StudioExploreListInput) => Promise<StudioExploreListResult>;
  recordRemix: (input: StudioExploreRecordRemixInput) => Promise<StudioExploreRecordRemixResult>;
}

export function createStudioExploreCatalog(request: typeof fetch): StudioExploreCatalog {
  const failure = sourceText("error.marketplace.catalogLoadFailed");
  return {
    async list(input) {
      const parsed = parseStudioExploreListInput(input);
      const response = await request(studioExploreListPath(parsed), {
        method: "GET",
        headers: { accept: "application/json" },
      });
      if (!response.ok) throw new Error(failure);
      const list = readStudioExploreList(await response.json());
      if (!list) throw new Error(failure);
      return list;
    },
    async recordRemix(input) {
      const parsed = parseStudioExploreRecordRemixInput(input);
      const response = await request(`/api/browser${studioExploreRemixPath(parsed.appId)}`, {
        method: "POST",
        headers: { accept: "application/json", "content-type": "application/json", "X-OpenBot-Browser": "1" },
        credentials: "same-origin",
        cache: "no-store",
        body: JSON.stringify({ receiptId: parsed.receiptId }),
      });
      if (!response.ok) return { ok: false };
      const value = await response.json().catch(() => null);
      return isStudioExploreRecordRemixResult(value) ? value : { ok: false };
    },
  };
}
