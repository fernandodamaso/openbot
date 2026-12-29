import {
  mergeStudioAppPatches,
  STUDIO_APP_PIECE_LIMIT,
  type StudioAnswerFields,
  type StudioAppInput,
  type StudioAppPatch,
  type StudioAppResult,
  studioAppItems,
} from "@openbot/contracts/studio-apps";

export type StudioAppRequest = (input: StudioAppInput) => Promise<StudioAppResult>;
export type StudioAppSaveProblem = "full" | "failed";

const READ_ATTEMPTS = 4;
const SAVE_RETRIES_MS = [2_000, 4_000, 8_000, 16_000, 30_000];
const REPORTED_FAILURE = 2;
const queues = new Map<string, Promise<unknown>>();
const erasures = new Map<string, number>();
const unsavedData = new Map<string, UnsavedAppData>();
let forgottenAccounts = 0;

interface UnsavedAppData {
  patch: StudioAppPatch;
  erasure: number;
}

export function forgetUnsavedAppData(): void {
  forgottenAccounts++;
  unsavedData.clear();
}

function inOrder<T>(key: string, run: () => Promise<T>): Promise<T> {
  const next = (queues.get(key) ?? Promise.resolve()).then(run, run);
  queues.set(key, next);
  const finished = () => {
    if (queues.get(key) === next) queues.delete(key);
  };
  next.then(finished, finished);
  return next;
}

async function readItems(request: StudioAppRequest, agentId: string): Promise<Record<string, string> | undefined> {
  for (let attempt = 0; attempt < READ_ATTEMPTS; attempt++) {
    let from = 0;
    let revision: number | undefined;
    let text = "";
    for (;;) {
      const piece = await request({ kind: "read", agentId, from });
      if (piece.kind === "unavailable") return undefined;
      if (piece.kind !== "saved") throw new Error("App data was not read.");
      if (revision !== undefined && piece.revision !== revision) break;
      revision = piece.revision;
      text += piece.text;
      if (piece.next === null) {
        const items = studioAppItems(JSON.parse(text));
        if (!items) throw new Error("App data is damaged.");
        return items;
      }
      from = piece.next;
    }
  }
  throw new Error("App data changed too often.");
}

function patchedItems(items: Record<string, string>, patch: StudioAppPatch): Record<string, string> {
  return mergeStudioAppPatches({ clear: true, set: items, remove: [] }, patch).set;
}

async function writePatch(request: StudioAppRequest, agentId: string, patch: StudioAppPatch): Promise<StudioAppResult> {
  const text = JSON.stringify(patch);
  let result: StudioAppResult = { kind: "again" };
  for (let attempt = 0; attempt < 2 && result.kind === "again"; attempt++) {
    const id = crypto.randomUUID();
    for (let part = 0, from = 0; from < text.length; part++, from += STUDIO_APP_PIECE_LIMIT) {
      const last = from + STUDIO_APP_PIECE_LIMIT >= text.length;
      const piece = text.slice(from, from + STUDIO_APP_PIECE_LIMIT);
      result = await request({ kind: "write", agentId, id, part, last, text: piece });
      if (result.kind !== "written") break;
    }
  }
  return result;
}

export function createStudioAppData(
  request: StudioAppRequest,
  target: { serverId: string; agentId: string },
  onProblem: (problem: StudioAppSaveProblem) => void,
) {
  const { agentId } = target;
  const key = `${target.serverId}:${agentId}`;
  let scheduled = false;
  let failures = 0;
  let reported = false;
  const erasure = () => forgottenAccounts + (erasures.get(key) ?? 0);
  const report = (problem: StudioAppSaveProblem) => {
    if (reported) return;
    reported = true;
    onProblem(problem);
  };
  const currentWaiting = () => {
    const waiting = unsavedData.get(key);
    return waiting?.erasure === erasure() ? waiting.patch : undefined;
  };
  const scheduleSave = () => {
    if (scheduled) return;
    scheduled = true;
    void inOrder(key, saveWaiting);
  };
  const saveWaiting = async () => {
    scheduled = false;
    const patch = currentWaiting();
    unsavedData.delete(key);
    if (!patch) return;
    const erasureAtStart = erasure();
    const result = await writePatch(request, agentId, patch).catch(() => ({ kind: "again" as const }));
    if (result.kind !== "again") {
      failures = 0;
      if (result.kind === "full") report("full");
      return;
    }
    if (erasureAtStart !== erasure()) return;
    const newer = currentWaiting();
    unsavedData.set(key, {
      patch: newer ? mergeStudioAppPatches(patch, newer) : patch,
      erasure: erasureAtStart,
    });
    failures++;
    if (failures >= REPORTED_FAILURE) report("failed");
    if (scheduled) return;
    const delay = SAVE_RETRIES_MS[failures - 1];
    if (delay === undefined) return;
    scheduled = true;
    setTimeout(() => void inOrder(key, saveWaiting), delay);
  };
  return {
    read() {
      reported = false;
      return inOrder(key, async () => {
        const items = await readItems(request, agentId);
        const unsaved = currentWaiting();
        if (!items || !unsaved) return items;
        failures = 0;
        scheduleSave();
        return patchedItems(items, unsaved);
      });
    },
    save(patch: StudioAppPatch) {
      const older = currentWaiting();
      unsavedData.set(key, { patch: older ? mergeStudioAppPatches(older, patch) : patch, erasure: erasure() });
      scheduleSave();
    },
    async answer(form: string, fields: StudioAnswerFields) {
      try {
        const result = await inOrder(key, () => request({ kind: "answer", agentId, form, fields }));
        if (result.kind !== "written" && result.kind !== "unavailable") report("failed");
      } catch {
        report("failed");
      }
    },
    async clear() {
      erasures.set(key, (erasures.get(key) ?? 0) + 1);
      const result = await inOrder(key, () => request({ kind: "clear", agentId }));
      if (result.kind !== "written") throw new Error("App data was not deleted.");
    },
  };
}
