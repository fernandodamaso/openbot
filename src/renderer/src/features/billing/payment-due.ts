import type { BillingPaymentDueProduct } from "@openbot/contracts/billing";
import type { BillingDesktopApi } from "@openbot/contracts/ipc";
import { currentText } from "@openbot/ui/text";
import { type Accessor, createSignal } from "solid-js";
import { actionToast } from "../../action-toast";
import { type DesktopAnalyticsProperties, desktopAnalytics } from "../../analytics";

type PaymentDueCalls = Pick<BillingDesktopApi, "getPaymentDue" | "openPortal">;
type AnalyticsProduct = DesktopAnalyticsProperties<"payment_due_banner">["product"];

const RELOAD_MS = 6 * 60 * 60_000;
const QUICK_FOCUS_RELOAD_MS = 30_000;

export interface PaymentDue {
  products: Accessor<readonly BillingPaymentDueProduct[]>;
  opening: Accessor<boolean>;
  follow: (accountId: string) => (() => void) | undefined;
  updatePayment: () => Promise<void>;
}

export function createPaymentDue(billing: () => PaymentDueCalls): PaymentDue {
  const [products, setProducts] = createSignal<readonly BillingPaymentDueProduct[]>([]);
  const [opening, setOpening] = createSignal(false);
  let followedAccountId = "";
  let shownProduct: AnalyticsProduct | null = null;
  let loadedAt = 0;
  let loadFailed = false;

  async function load(): Promise<void> {
    const accountId = followedAccountId;
    loadedAt = Date.now();
    try {
      const due = await billing().getPaymentDue();
      if (accountId !== followedAccountId) return;
      loadFailed = false;
      setProducts(due.products);
      const product = analyticsProduct(due.products);
      if (product && product !== shownProduct) track("shown", product);
      shownProduct = product;
    } catch {
      if (accountId === followedAccountId) loadFailed = true;
    }
  }

  function loadWhenOlderThan(ageMs: number): void {
    if (Date.now() - loadedAt >= ageMs) void load();
  }

  function follow(accountId: string): (() => void) | undefined {
    if (accountId !== followedAccountId) {
      followedAccountId = accountId;
      setProducts([]);
      shownProduct = null;
      loadedAt = 0;
      loadFailed = false;
    }
    if (!accountId) return undefined;
    const focus = () => loadWhenOlderThan(shownProduct || loadFailed ? QUICK_FOCUS_RELOAD_MS : RELOAD_MS);
    const timer = window.setInterval(() => void load(), RELOAD_MS);
    window.addEventListener("focus", focus);
    loadWhenOlderThan(RELOAD_MS);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", focus);
    };
  }

  async function updatePayment(): Promise<void> {
    if (opening()) return;
    setOpening(true);
    try {
      await billing().openPortal({ flow: "manage" });
      if (shownProduct) track("opened", shownProduct);
      loadedAt = 0;
    } catch (error) {
      const text = currentText();
      actionToast.error(text.errorMessage(error, text.t("billing.portalFailed")));
    } finally {
      setOpening(false);
    }
  }

  return { products, opening, follow, updatePayment };
}

function analyticsProduct(products: readonly BillingPaymentDueProduct[]): AnalyticsProduct | null {
  if (products.length > 1) return "both";
  return products[0] ?? null;
}

function track(action: DesktopAnalyticsProperties<"payment_due_banner">["action"], product: AnalyticsProduct): void {
  desktopAnalytics.track("payment_due_banner", { action, product });
}
