import { LIVE_CREDIT_PRESETS } from "@openbot/contracts/live-apps";
import {
  Badge,
  Button,
  CopyButton,
  Dialog,
  IconButton,
  Progress,
  QrCode,
  ScanLine,
  SlidingTabs,
  toast,
  X,
} from "@openbot/ui";
import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, For, onCleanup, Show } from "solid-js";
import { useText } from "../../text";

export type SiteState = "live" | "edits" | "paused" | "blocked";

type SiteTier = (typeof LIVE_CREDIT_PRESETS)[number];

const TIER_LABEL = {
  0: "app.gameStudio.shareTierFree",
  25: "app.gameStudio.shareTierSmall",
  100: "app.gameStudio.shareTierMedium",
  500: "app.gameStudio.shareTierLarge",
} as const satisfies Record<SiteTier, string>;
const STATE_BADGE = {
  live: "success-light",
  edits: "warning-light",
  paused: "warning-light",
  blocked: "destructive-light",
} as const satisfies Record<SiteState, string>;
const LARGEST_TIER: SiteTier = 500;
const NEAR_LIMIT = 0.8;
const QR_SIZE = 168;

export const isLimitReached = (cap: number, used: number) => cap > 0 && used >= cap;

export const nextSiteTier = (cap: number, used: number) =>
  LIVE_CREDIT_PRESETS.find((tier) => tier > cap && tier > used) ?? null;

const siteTier = (cap: number): SiteTier => LIVE_CREDIT_PRESETS.find((tier) => tier >= cap) ?? LARGEST_TIER;

const usedShare = (cap: number, used: number) => (cap > 0 ? Math.min(1, used / cap) : 0);

function splitHost(url: string): { name: string; domain: string } {
  const { host } = new URL(url);
  const dot = host.indexOf(".");
  return dot < 0 ? { name: host, domain: "" } : { name: host.slice(0, dot), domain: host.slice(dot) };
}

export function SiteDot(props: { state: SiteState }) {
  return <span class="site-dot" data-state={props.state} aria-hidden="true" />;
}

export function SiteModal(props: { open: boolean; label: string; onClose: () => void; children: JSX.Element }) {
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  onCleanup(() => {
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const active = document.activeElement;
        if (opener?.isConnected && (!active || active === document.body)) opener.focus({ preventScroll: true });
      }),
    );
  });
  return (
    <Dialog.Root open={props.open} onOpenChange={(open) => !open && props.onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay class="ui-confirm-dialog-overlay">
          <Dialog.Content
            as="section"
            class="site-modal"
            aria-label={props.label}
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus();
            }}
          >
            {props.children}
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function SiteModalHeader(props: {
  title: string;
  state?: SiteState | undefined;
  status?: string | undefined;
  note?: string | undefined;
  onClose: () => void;
}) {
  const { t } = useText();
  return (
    <header class="site-modal-header">
      <div class="site-modal-heading">
        <Dialog.Title as="h2">{props.title}</Dialog.Title>
        <Show when={props.state}>
          {(state) => (
            <Badge variant={STATE_BADGE[state()]} role="status" class="site-status">
              {props.status}
            </Badge>
          )}
        </Show>
        <Show when={props.note}>
          <p>{props.note}</p>
        </Show>
      </div>
      <IconButton type="button" variant="ghost" label={t("common.close")} onClick={() => props.onClose()}>
        <X aria-hidden="true" />
      </IconButton>
    </header>
  );
}

export function SiteAddress(props: { url: string; disabled?: boolean | undefined; onOpen?: (() => void) | undefined }) {
  const { t } = useText();
  const host = createMemo(() => splitHost(props.url));
  return (
    <Button
      as="a"
      variant="link"
      class="site-address"
      href={props.disabled ? undefined : props.url}
      aria-disabled={props.disabled ? "true" : undefined}
      target="_blank"
      rel="noreferrer"
      aria-label={t("settings.hostedSites.openLabel", { hostname: `${host().name}${host().domain}` })}
      onClick={(event: MouseEvent) => {
        if (!props.onOpen) return;
        event.preventDefault();
        if (!props.disabled) props.onOpen();
      }}
    >
      <span class="site-address-name">{host().name}</span>
      <span class="site-address-domain">{host().domain}</span>
    </Button>
  );
}

export function SiteLinkField(props: { url: string; copy: boolean; onOpen?: (() => void) | undefined }) {
  const { t } = useText();
  const [codeOpen, setCodeOpen] = createSignal(false);
  return (
    <div>
      <div class="site-link">
        <SiteAddress url={props.url} onOpen={props.onOpen} />
        <IconButton
          type="button"
          variant="ghost"
          label={t("app.gameStudio.shareCodeToggle")}
          aria-expanded={codeOpen() ? "true" : "false"}
          onClick={() => setCodeOpen((open) => !open)}
        >
          <ScanLine aria-hidden="true" />
        </IconButton>
        <Show when={props.copy}>
          <CopyButton
            iconOnly
            variant="ghost"
            size="icon-sm"
            value={props.url}
            label={t("billing.referral.link.copy")}
            aria-label={t("billing.referral.link.copy")}
            onCopyError={() => toast.error(t("billing.referral.link.copyFailed"))}
          />
        </Show>
      </div>
      <SiteFold open={codeOpen()}>
        <div class="site-code">
          <QrCode value={props.url} label={t("app.gameStudio.shareCode")} size={QR_SIZE} />
        </div>
      </SiteFold>
    </div>
  );
}

export function SiteCopyAction(props: { url: string }) {
  const { t } = useText();
  return (
    <CopyButton
      variant="default"
      size="default"
      fullWidth
      value={props.url}
      label={t("billing.referral.link.copy")}
      onCopyError={() => toast.error(t("billing.referral.link.copyFailed"))}
    />
  );
}

export function SiteFold(props: { open: boolean; children: JSX.Element }) {
  return (
    <div class="site-fold" data-open={props.open ? "" : undefined} inert={!props.open}>
      <div>{props.children}</div>
    </div>
  );
}

export function useSiteTierName() {
  const { t } = useText();
  return (cap: number) => t(TIER_LABEL[siteTier(cap)]);
}

export function SiteUsage(props: { cap: number; used: number }) {
  const { t, format } = useText();
  const percent = () => Math.floor(usedShare(props.cap, props.used) * 100);
  return (
    <div class="site-usage" data-level={percent() >= NEAR_LIMIT * 100 ? "warning" : undefined}>
      <Progress value={percent()} aria-label={t("app.gameStudio.shareUsageLabel")} />
      <span>{format.percent(percent() / 100)}</span>
    </div>
  );
}

export function SiteTierField(props: { cap: number; used: number; onSave: (cap: number) => Promise<void> }) {
  const { t, format } = useText();
  const tierName = useSiteTierName();
  const [draft, setDraft] = createSignal<number | null>(null);
  const cap = () => draft() ?? props.cap;
  let wanted: number | null = null;
  let sending: number | null = null;
  let closed = false;
  onCleanup(() => {
    closed = true;
  });

  async function save(next: number) {
    setDraft(next);
    if (sending !== null) {
      wanted = next === sending ? null : next;
      return;
    }
    wanted = next;
    while (wanted !== null) {
      sending = wanted;
      wanted = null;
      await props.onSave(sending);
    }
    sending = null;
    if (!closed) setDraft(null);
  }

  return (
    <div class="site-tier">
      <div class="site-tier-header">
        <span>{t("app.gameStudio.shareUsageLabel")}</span>
        <span>
          {cap() > 0
            ? t("app.gameStudio.shareTierMax", { credits: format.number(cap()) })
            : t("app.gameStudio.shareTierNoCredits")}
        </span>
      </div>
      <SlidingTabs.Root
        value={String(siteTier(cap()))}
        onChange={(value: string) => {
          if (Number(value) !== siteTier(cap())) void save(Number(value));
        }}
      >
        <SlidingTabs.List aria-label={t("app.gameStudio.shareUsageLabel")}>
          <For each={LIVE_CREDIT_PRESETS}>
            {(tier) => <SlidingTabs.Trigger value={String(tier)}>{tierName(tier)}</SlidingTabs.Trigger>}
          </For>
        </SlidingTabs.List>
      </SlidingTabs.Root>
      <SiteFold open={cap() > 0}>
        <SiteUsage cap={cap()} used={props.used} />
      </SiteFold>
    </div>
  );
}
