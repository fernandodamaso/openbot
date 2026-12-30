import type {
  CrmActivity,
  CrmAgentLevel,
  CrmApplyResult,
  CrmChange,
  CrmCustomer,
  CrmCustomerPatch,
  CrmOverview,
  CrmPayment,
  CrmPrivateField,
  CrmProposal,
  CrmSource,
  CrmSourceKind,
  CrmStatus,
  CrmTag,
} from "@openbot/contracts/ipc";
import { useText } from "@openbot/ui/text";
import { createEffect, createMemo, createStore } from "solid-js";
import { createClock } from "../dashboard/dashboard-time";
import { type CrmAgent, type CrmLayout, readCrmLayout, statusLabel, todayIso } from "./crm-model";

export interface CrmData {
  overview: CrmOverview | null;
  customers: readonly CrmCustomer[];
  open: readonly CrmPayment[];
  paid: readonly CrmPayment[];
  paidLoaded: boolean;
}

export interface CrmDrawerData {
  customerId: string;
  activity: readonly CrmActivity[] | null;
  paid: readonly CrmPayment[] | null;
}

export type CrmApply = (change: CrmChange) => Promise<CrmApplyResult | null>;

export interface CrmSourceActions {
  connect(kind: CrmSourceKind, key: string): Promise<boolean>;
  disconnect(sourceId: string): Promise<boolean>;
  sync(sourceId: string): Promise<boolean>;
  openKeyPage(kind: CrmSourceKind): void;
}

export type CrmForm =
  | { kind: "customer" }
  | { kind: "source" }
  | { kind: "payment"; customerId: string | null; paymentId?: string }
  | { kind: "plan"; customerId: string; planId?: string }
  | { kind: "split"; paymentId: string };

export interface CrmConnectorsRequest {
  requested: () => boolean;
  taken: () => void;
}

export interface CrmViewProps {
  data: CrmData;
  agents: readonly CrmAgent[];
  selected: string | null;
  drawer: CrmDrawerData | null;
  initialLayout: CrmLayout;
  onLayoutChange: (layout: CrmLayout) => void;
  apply: CrmApply;
  sources: CrmSourceActions;
  onOpenUrl: (url: string) => void;
  onLoadPaid: () => void;
  onSelect: (customerId: string | null) => void;
  connectors?: CrmConnectorsRequest | undefined;
}

interface ViewState {
  query: string;
  agents: boolean;
  form: CrmForm | null;
  picked: string[];
}

function createListChanges<Item extends string>(
  saved: () => readonly Item[],
  send: (items: Item[]) => Promise<boolean>,
) {
  const applied = new Map<Item, boolean>();
  let last: Promise<unknown> = Promise.resolve();
  createEffect(
    () => saved().join("\n"),
    () => applied.clear(),
  );
  return (item: Item, on: boolean): Promise<boolean> => {
    const change = last.then(async () => {
      const wanted = new Map(applied).set(item, on);
      const kept = saved().filter((entry) => !wanted.has(entry));
      const added = [...wanted].flatMap(([entry, shown]) => (shown ? [entry] : []));
      const done = await send([...kept, ...added]);
      if (done) applied.set(item, on);
      return done;
    });
    last = change.catch(() => undefined);
    return change;
  };
}

export function createCrmView(props: CrmViewProps) {
  const { t } = useText();
  const [layout, setLayout] = createStore<CrmLayout>(readCrmLayout(props.initialLayout));
  const [view, setView] = createStore<ViewState>({ query: "", agents: false, form: null, picked: [] });

  createEffect(
    () => ({ saved: JSON.stringify(layout), save: props.onLayoutChange }),
    ({ saved, save }) => save(readCrmLayout(JSON.parse(saved))),
    { defer: true },
  );

  const now = createClock();
  const today = createMemo(() => {
    void now();
    void props.data.customers;
    return todayIso();
  });
  const overview = () => props.data.overview;
  const customers = createMemo(() => new Map(props.data.customers.map((customer) => [customer.id, customer])));
  const statuses = createMemo(() => new Map((overview()?.statuses ?? []).map((status) => [status.id, status])));
  const tags = createMemo(() => new Map((overview()?.tags ?? []).map((tag) => [tag.id, tag])));
  const agents = createMemo(() => new Map(props.agents.map((agent) => [agent.id, agent])));
  const payments = createMemo(() => [...props.data.open, ...props.data.paid]);
  const privateFields = () => overview()?.privateFields ?? [];
  const access = () => overview()?.agentIds ?? [];
  const trusted = () => overview()?.trustedAgentIds;

  const ok = async (change: CrmChange): Promise<boolean> => (await props.apply(change))?.ok === true;
  const setPrivate = createListChanges(privateFields, (fields) => ok({ kind: "private-fields", fields }));
  const setAccess = createListChanges(access, (agentIds) => ok({ kind: "agent-access", agentIds }));

  const crm = {
    layout,
    setLayout,
    view,
    setView,
    today,
    data: () => props.data,
    agents: () => props.agents,
    selected: () => props.selected,
    drawer: () => (props.drawer && props.drawer.customerId === props.selected ? props.drawer : null),
    customers: () => props.data.customers,
    payments,
    statuses: () => overview()?.statuses ?? [],
    tags: () => overview()?.tags ?? [],
    proposals: () => overview()?.proposals ?? [],
    source: (kind: CrmSourceKind): CrmSource | undefined => overview()?.sources.find((source) => source.kind === kind),
    sourceActions: () => props.sources,
    openLink: (event: MouseEvent, url: string) => {
      event.preventDefault();
      props.onOpenUrl(url);
    },
    access,
    trusted,
    customer: (id: string | null | undefined): CrmCustomer | undefined =>
      id === null || id === undefined ? undefined : customers().get(id),
    status: (id: string): CrmStatus | undefined => statuses().get(id),
    statusText: (id: string) => statusLabel(t, statuses().get(id), id),
    tag: (id: string): CrmTag | undefined => tags().get(id),
    tagLabels: (ids: readonly string[]) => ids.flatMap((id) => tags().get(id)?.label ?? []),
    agent: (id: string | null | undefined): CrmAgent | undefined =>
      id === null || id === undefined ? undefined : agents().get(id),
    agentName: (id: string | null | undefined) =>
      id === null || id === undefined ? t("crm.owner.none") : (agents().get(id)?.name ?? t("crm.owner.unknown")),
    paymentsOf: (customerId: string): CrmPayment[] => {
      const open = props.data.open.filter((payment) => payment.customerId === customerId);
      const drawer = props.drawer?.customerId === customerId ? props.drawer.paid : null;
      const paid = drawer ?? props.data.paid.filter((payment) => payment.customerId === customerId);
      return [...open, ...paid];
    },
    payment: (id: string): CrmPayment | undefined =>
      payments().find((payment) => payment.id === id) ?? props.drawer?.paid?.find((payment) => payment.id === id),
    isPrivate: (field: CrmPrivateField) => privateFields().includes(field),

    select(customerId: string | null) {
      setView((draft) => {
        draft.agents = false;
      });
      props.onSelect(customerId);
    },
    toggleAgents() {
      const open = !view.agents;
      setView((draft) => {
        draft.agents = open;
      });
      if (open) props.onSelect(null);
    },
    closePanel() {
      setView((draft) => {
        draft.agents = false;
      });
      props.onSelect(null);
    },
    openForm(form: CrmForm) {
      setView((draft) => {
        draft.form = form;
      });
    },
    closeForm() {
      setView((draft) => {
        draft.form = null;
      });
    },
    loadPaid() {
      if (!props.data.paidLoaded) props.onLoadPaid();
    },

    ok,
    async created(change: CrmChange): Promise<string | null> {
      const result = await props.apply(change);
      return result?.ok === true ? result.id : null;
    },
    updateCustomer(customer: CrmCustomer, patch: CrmCustomerPatch) {
      return crm.ok({ kind: "customer-update", customerId: customer.id, patch, baseRevision: customer.revision });
    },
    setTags(customer: CrmCustomer, tagIds: string[]) {
      return crm.ok({ kind: "customer-tags", customerId: customer.id, tagIds });
    },
    async createTag(customer: CrmCustomer, label: string) {
      const id = await crm.created({ kind: "tag-create", label });
      if (id !== null && !customer.tagIds.includes(id)) await crm.setTags(customer, [...customer.tagIds, id]);
    },
    async createStatus(customer: CrmCustomer, label: string) {
      const id = await crm.created({ kind: "status-create", label });
      const current = crm.customer(customer.id) ?? customer;
      if (id !== null) await crm.updateCustomer(current, { statusId: id });
    },
    setPrivate,
    setAgentLevel(agentId: string, level: CrmAgentLevel): Promise<boolean> {
      if (trusted() === undefined) return setAccess(agentId, level !== "none");
      return ok({ kind: "agent-level", agentId, level });
    },
    markPaid(paymentIds: readonly string[]) {
      if (paymentIds.length === 0) return Promise.resolve(false);
      return crm.ok({ kind: "payment-paid", paymentIds: [...paymentIds], paidAt: new Date().toISOString() });
    },
    markUnpaid(paymentId: string) {
      return crm.ok({ kind: "payment-paid", paymentIds: [paymentId], paidAt: null });
    },
    decide(proposal: CrmProposal, approve: boolean) {
      return crm.ok({ kind: "proposal-decide", proposalId: proposal.id, approve });
    },
  };
  return crm;
}

export type CrmViewModel = ReturnType<typeof createCrmView>;
