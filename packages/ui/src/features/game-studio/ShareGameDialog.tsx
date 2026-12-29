import {
  SHARED_LINK_RENEW_MS,
  type StudioShareInput,
  type StudioShareProblem,
  type StudioShareResult,
} from "@openbot/contracts/game-studio";
import { Button, ConfirmDialog, CopyButton, Input, QrCode, Share2, SwitchField, toast } from "@openbot/ui";
import { createSignal, For, onCleanup, Show, untrack } from "solid-js";
import { useText } from "../../text";

export type ShareGame = (kind: StudioShareInput["kind"], id: string) => Promise<StudioShareResult>;
export type RemixGame = (id: string, allow: boolean | null) => Promise<boolean | null>;

const PROBLEM_TEXT = {
  empty: "app.gameStudio.shareEmpty",
  busy: "app.gameStudio.busyVersion",
  large: "app.gameStudio.shareLarge",
  secret: "app.gameStudio.shareSecret",
  limit: "app.gameStudio.shareLimit",
  signIn: "app.gameStudio.shareSignIn",
  failed: "app.gameStudio.shareFailed",
} as const satisfies Record<StudioShareProblem, string>;

type SharedLink = Extract<StudioShareResult, { kind: "shared" }>;
type ShareProject = { id: string; name: string };

export function ShareGameDialog(props: {
  project: ShareProject;
  others: readonly ShareProject[];
  onShare: ShareGame;
  onRemix?: RemixGame | undefined;
  onClose: () => void;
}) {
  const { t, format } = useText();
  const [link, setLink] = createSignal<SharedLink>();
  const [problem, setProblem] = createSignal<StudioShareProblem>();
  const [remix, setRemix] = createSignal<boolean | null>(null);
  const [work, setWork] = createSignal<StudioShareInput["kind"] | null>("status");
  const [stopping, setStopping] = createSignal<ShareProject>();
  const [sharedOthers, setSharedOthers] = createSignal<readonly ShareProject[]>([]);
  let closed = false;
  onCleanup(() => {
    closed = true;
  });

  const ask = (kind: StudioShareInput["kind"], id: string) =>
    props.onShare(kind, id).catch((): StudioShareResult => ({ kind: "refused", problem: "failed" }));
  async function findSharedOthers() {
    const others = untrack(() => props.others);
    for (const other of others) {
      const result = await ask("status", other.id);
      if (closed || untrack(problem) !== "limit") return;
      if (result.kind === "shared") setSharedOthers((found) => [...found, other]);
    }
  }
  function refuse(result: StudioShareResult) {
    const reason = result.kind === "refused" ? result.problem : "failed";
    setProblem(reason);
    setSharedOthers([]);
    if (reason === "limit") void findSharedOthers();
  }
  async function request(kind: StudioShareInput["kind"]) {
    const result = await ask(kind, props.project.id);
    if (closed) return result;
    setWork(null);
    if (result.kind === "shared") setLink(result);
    else if (result.kind === "private") setLink(undefined);
    else refuse(result);
    return result;
  }
  async function run(kind: StudioShareInput["kind"]) {
    setWork(kind);
    setProblem(undefined);
    await request(kind);
  }
  const saveRemix = (allow: boolean | null) => props.onRemix?.(props.project.id, allow).catch(() => null);
  async function changeRemix(allow: boolean) {
    const shared = link();
    setWork("share");
    setProblem(undefined);
    const saved = await saveRemix(allow);
    if (saved !== allow) {
      if (closed) return;
      setWork(null);
      setProblem("failed");
      return;
    }
    if (!closed) setRemix(allow);
    if (shared && (shared.current || !allow)) {
      const result = await request("share");
      if (result.kind === "shared") return;
      if ((await saveRemix(!allow)) === !allow && !closed) setRemix(!allow);
    } else if (!closed) setWork(null);
  }
  untrack(() => {
    void request("status");
    void saveRemix(null)?.then((allowed) => {
      if (!closed) setRemix(allowed ?? null);
    });
  });

  const ending = () => (link()?.expiresAt ?? 0) - Date.now() < SHARED_LINK_RENEW_MS;
  const outdated = () => !!link() && (!link()?.current || ending());
  const choosing = () => !stopping() && problem() === "limit" && sharedOthers().length > 0;
  const error = () => {
    if (stopping() || choosing()) return undefined;
    const current = problem();
    return current ? t(PROBLEM_TEXT[current]) : undefined;
  };
  const note = (shared: SharedLink) => {
    if (!shared.current) return t("app.gameStudio.shareOld");
    const date = format.date(shared.expiresAt, { dateStyle: "long" });
    return t(ending() ? "app.gameStudio.shareEnding" : "app.gameStudio.shareUntil", { date });
  };
  const confirmLabel = () => {
    if (!link()) return t("app.gameStudio.shareMake");
    return t(outdated() ? "app.gameStudio.shareUpdate" : "common.done");
  };
  const askStop = () => (link() && !stopping() ? () => setStopping(props.project) : undefined);
  async function stop(project: ShareProject) {
    if (project.id === props.project.id) {
      await run("stop");
      if (!closed) setStopping(undefined);
      return;
    }
    setWork("stop");
    const result = await ask("stop", project.id);
    if (closed) return;
    setStopping(undefined);
    if (result.kind === "private") return run("share");
    setWork(null);
    refuse(result);
  }
  const title = () => {
    const stopped = stopping();
    if (stopped) return t("app.gameStudio.shareStopTitle", { name: stopped.name });
    return t("app.gameStudio.shareTitle", { name: props.project.name });
  };
  const description = () => {
    if (stopping()) return t("app.gameStudio.shareStopHint");
    if (choosing()) return t("app.gameStudio.shareLimit");
    return link() ? undefined : t("app.gameStudio.shareIntro");
  };
  function confirm() {
    const project = stopping();
    if (project) return stop(project);
    return link() && !outdated() ? props.onClose() : run("share");
  }
  return (
    <ConfirmDialog
      open
      tone={stopping() ? "destructive" : "default"}
      icon={<Share2 />}
      dismissWhilePending
      hideCancel={!stopping() && !!link() && !outdated()}
      cancelLabel={t(link() && !stopping() ? "common.close" : "common.cancel")}
      pending={work() !== null}
      pendingLabel={work() === "share" ? t("app.gameStudio.shareMaking") : undefined}
      title={title()}
      description={description()}
      error={error()}
      secondaryLabel={t("app.gameStudio.shareStop")}
      onSecondary={askStop()}
      confirmLabel={stopping() ? t("app.gameStudio.shareStop") : confirmLabel()}
      onCancel={() => (stopping() && work() === null ? setStopping(undefined) : props.onClose())}
      onConfirm={confirm}
    >
      <Show when={!stopping() && link()}>
        {(shared) => (
          <div class="studio-share">
            <div class="studio-share-link">
              <Input
                readonly
                value={shared().url}
                aria-label={t("app.gameStudio.shareLink")}
                onFocus={(event) => event.currentTarget.select()}
              />
              <CopyButton
                variant="outline"
                size="default"
                value={shared().url}
                label={t("billing.referral.link.copy")}
                onCopyError={() => toast.error(t("billing.referral.link.copyFailed"))}
              />
            </div>
            <p>{note(shared())}</p>
            <div class="studio-share-code">
              <QrCode value={shared().url} label={t("app.gameStudio.shareCode")} size={144} />
              <p>{t("app.gameStudio.shareCodeHint")}</p>
            </div>
          </div>
        )}
      </Show>
      <Show when={choosing()}>
        <ul class="studio-share-others">
          <For each={sharedOthers()}>
            {(other) => (
              <li>
                <span dir="auto">{other.name}</span>
                <Button type="button" variant="secondary" disabled={work() !== null} onClick={() => setStopping(other)}>
                  {t("app.gameStudio.shareStop")}
                </Button>
              </li>
            )}
          </For>
        </ul>
      </Show>
      <Show when={!stopping() && !choosing() && remix() !== null}>
        <SwitchField
          class="studio-share-remix"
          label={t("app.gameStudio.remix")}
          description={t("app.gameStudio.remixHint")}
          checked={remix() === true}
          disabled={work() !== null}
          onChange={(allow: boolean) => void changeRemix(allow)}
        />
      </Show>
    </ConfirmDialog>
  );
}
