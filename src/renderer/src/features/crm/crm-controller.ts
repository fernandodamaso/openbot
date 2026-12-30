import type { CrmApplyResult, CrmChange, CrmPaymentPageInput } from "@openbot/contracts/ipc";
import { toast } from "@openbot/ui";
import { type CrmLayout, defaultCrmLayout, readCrmLayout, SOURCE_KEY_PAGE } from "@openbot/ui/features/crm/crm-model";
import type { CrmData, CrmDrawerData, CrmViewProps } from "@openbot/ui/features/crm/crm-state";
import { useText } from "@openbot/ui/text";
import { createSignal, createStore, onCleanup, reconcile } from "solid-js";
import {
  agentAccess,
  applyCustomerEdit,
  type CrmAccessChange,
  type CrmAgentAccess,
  type CrmCustomerEdit,
  customerEdit,
  isAccessChange,
  rollBackCustomerEdit,
  showAgentAccess,
  withAgentAccess,
} from "./crm-optimistic";
import type { CrmChangeCause, CrmHost } from "./crm-port";

const LAYOUT_KEY = "openbot:crm-layout:";
const CHANGE_DELAY_MS = 200;

function readLayout(serverId: string): CrmLayout {
  try {
    const saved = window.localStorage.getItem(LAYOUT_KEY + serverId);
    return saved === null ? defaultCrmLayout() : readCrmLayout(JSON.parse(saved));
  } catch {
    return defaultCrmLayout();
  }
}

function writeLayout(serverId: string, layout: CrmLayout): void {
  try {
    window.localStorage.setItem(LAYOUT_KEY + serverId, JSON.stringify(layout));
  } catch {}
}

async function allPages<Page, Item, Cursor>(
  read: (after: Cursor | undefined) => Promise<Page>,
  items: (page: Page) => readonly Item[],
  next: (page: Page) => Cursor | null,
): Promise<Item[]> {
  const list: Item[] = [];
  let after: Cursor | undefined;
  for (;;) {
    const page = await read(after);
    list.push(...items(page));
    const cursor = next(page);
    if (cursor === null || cursor === after) return list;
    after = cursor;
  }
}

const EMPTY: CrmData = { overview: null, customers: [], open: [], paid: [], paidLoaded: false };

export function createCrmController(host: CrmHost, serverId: string): Omit<CrmViewProps, "agents"> {
  const { t, errorMessage } = useText();
  const [data, setData] = createStore<{ value: CrmData }>({ value: EMPTY });
  const [drawer, setDrawer] = createStore<{ value: CrmDrawerData | null }>({ value: null });
  const [selected, setSelected] = createSignal<string | null>(null);
  const pendingEdits = new Map<CrmCustomerEdit, number | null>();
  const pendingAccess = new Map<CrmAccessChange, number | null>();
  let savedAccess: CrmAgentAccess | null = null;
  let accessQueue: Promise<unknown> = Promise.resolve();
  let applying = 0;
  let ownChanges = 0;
  let heldChanges = 0;
  let paidWanted = false;
  let loadRun = 0;
  let drawerRun = 0;
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const payments = (input: CrmPaymentPageInput) =>
    allPages(
      (after: string | undefined) => host.payments(after === undefined ? input : { ...input, after }),
      (page) => page.payments,
      (page) => page.next,
    );

  const shownAccess = (saved: CrmAgentAccess) => [...pendingAccess.keys()].reduce(withAgentAccess, saved);

  async function load(): Promise<void> {
    const run = ++loadRun;
    const wantPaid = paidWanted;
    try {
      const [overview, customers, open, paid] = await Promise.all([
        host.overview(),
        allPages(
          (after: number | undefined) => host.customers(after),
          (page) => page.customers,
          (page) => page.next,
        ),
        payments({ state: "open" }),
        wantPaid ? payments({ state: "paid" }) : Promise.resolve(null),
      ]);
      if (disposed || run !== loadRun) return;
      for (const [edit, settledRun] of pendingEdits) {
        if (settledRun !== null && run > settledRun) pendingEdits.delete(edit);
        else for (const customer of customers) applyCustomerEdit(customer, edit);
      }
      savedAccess = agentAccess(overview);
      for (const [change, settledRun] of pendingAccess)
        if (settledRun !== null && run > settledRun) pendingAccess.delete(change);
      showAgentAccess(overview, shownAccess(savedAccess));
      setData(reconcile({ value: { overview, customers, open, paid: paid ?? [], paidLoaded: paid !== null } }, "id"));
    } catch (error) {
      if (!disposed && run === loadRun) toast.error(errorMessage(error, t("crm.page.loadFailed")));
    }
  }

  async function loadDrawer(customerId: string): Promise<void> {
    const run = ++drawerRun;
    try {
      const [activity, paid] = await Promise.all([
        allPages(
          (after: string | undefined) => host.activity(after === undefined ? { customerId } : { customerId, after }),
          (page) => page.activity,
          (page) => page.next,
        ),
        payments({ state: "paid", customerId }),
      ]);
      if (disposed || run !== drawerRun || selected() !== customerId) return;
      setDrawer(reconcile({ value: { customerId, activity, paid } }, "id"));
    } catch (error) {
      if (!disposed && run === drawerRun) toast.error(errorMessage(error, t("crm.page.loadFailed")));
    }
  }

  function reload(): void {
    void load();
    const customerId = selected();
    if (customerId !== null) void loadDrawer(customerId);
  }

  function scheduleReload(): void {
    clearTimeout(timer);
    timer = setTimeout(reload, CHANGE_DELAY_MS);
  }

  function changed(cause: CrmChangeCause): void {
    if (cause === "resync") {
      ownChanges = 0;
      scheduleReload();
    } else if (ownChanges > 0) {
      ownChanges -= 1;
    } else if (applying > 0) {
      heldChanges += 1;
    } else {
      scheduleReload();
    }
  }

  function ownChangeDone(): void {
    if (heldChanges > 0) heldChanges -= 1;
    else ownChanges += 1;
  }

  function applyFinished(): void {
    applying -= 1;
    if (applying > 0 || heldChanges === 0) return;
    heldChanges = 0;
    scheduleReload();
  }

  const stop = host.onChanged(changed);
  onCleanup(() => {
    disposed = true;
    clearTimeout(timer);
    stop();
  });
  void load();

  async function sourceAction(action: () => Promise<CrmApplyResult>): Promise<boolean> {
    try {
      return (await action()).ok;
    } catch (error) {
      toast.error(errorMessage(error, t("crm.page.failed")));
      return false;
    } finally {
      if (!disposed) reload();
    }
  }

  function showEdit(edit: CrmCustomerEdit): void {
    pendingEdits.set(edit, null);
    setData((draft) => {
      const customer = draft.value.customers.find((item) => item.id === edit.customerId);
      if (customer !== undefined) applyCustomerEdit(customer, edit);
    });
  }

  function confirmEdit(edit: CrmCustomerEdit): void {
    pendingEdits.set(edit, loadRun);
    if (selected() === edit.customerId) void loadDrawer(edit.customerId);
  }

  function rollBackEdit(edit: CrmCustomerEdit): void {
    pendingEdits.delete(edit);
    setData((draft) => {
      const customer = draft.value.customers.find((item) => item.id === edit.customerId);
      if (customer !== undefined) rollBackCustomerEdit(customer, edit);
    });
  }

  function showAccess(): void {
    const saved = savedAccess;
    if (saved === null) return;
    setData((draft) => {
      if (draft.value.overview !== null) showAgentAccess(draft.value.overview, shownAccess(saved));
    });
  }

  async function applyAccess(change: CrmAccessChange): Promise<CrmApplyResult | null> {
    pendingAccess.set(change, null);
    showAccess();
    const sent = accessQueue.then(() => sendChange(change, null));
    accessQueue = sent;
    const result = await sent;
    if (disposed) return result;
    if (result?.ok === true) pendingAccess.set(change, loadRun - 1);
    else {
      pendingAccess.delete(change);
      showAccess();
    }
    return result;
  }

  function reloadNow(): void {
    clearTimeout(timer);
    reload();
  }

  async function sendChange(change: CrmChange, edit: CrmCustomerEdit | null): Promise<CrmApplyResult | null> {
    try {
      const result = await host.apply(change);
      if (disposed) return result;
      if (!result.ok) {
        if (edit !== null) rollBackEdit(edit);
        toast.info(t("crm.page.conflict"));
        reloadNow();
        return result;
      }
      ownChangeDone();
      if (edit === null) reloadNow();
      else confirmEdit(edit);
      return result;
    } catch (error) {
      if (disposed) return null;
      if (edit !== null) rollBackEdit(edit);
      toast.error(errorMessage(error, t("crm.page.failed")));
      reloadNow();
      return null;
    }
  }

  async function apply(change: CrmChange): Promise<CrmApplyResult | null> {
    const edit = customerEdit(change, data.value.customers);
    if (edit !== null) showEdit(edit);
    applying += 1;
    try {
      return await (isAccessChange(change) ? applyAccess(change) : sendChange(change, edit));
    } finally {
      applyFinished();
    }
  }

  return {
    get data() {
      return data.value;
    },
    get selected() {
      return selected();
    },
    get drawer() {
      return drawer.value;
    },
    initialLayout: readLayout(serverId),
    onLayoutChange: (layout) => writeLayout(serverId, layout),
    apply,
    sources: {
      connect: (kind, key) => sourceAction(() => host.sourceConnect({ kind, key })),
      disconnect: (sourceId) => sourceAction(() => host.sourceDisconnect({ sourceId })),
      sync: (sourceId) => sourceAction(() => host.sourceSync({ sourceId })),
      openKeyPage: (kind) => host.openUrl(SOURCE_KEY_PAGE[kind]),
    },
    onOpenUrl: (url) => host.openUrl(url),
    onLoadPaid() {
      if (paidWanted) return;
      paidWanted = true;
      void load();
    },
    onSelect(customerId) {
      setSelected(customerId);
      if (customerId === null) {
        drawerRun += 1;
        setDrawer((draft) => {
          draft.value = null;
        });
      } else if (customerId !== drawer.value?.customerId) {
        setDrawer((draft) => {
          draft.value = { customerId, activity: null, paid: null };
        });
        void loadDrawer(customerId);
      }
    },
  };
}
