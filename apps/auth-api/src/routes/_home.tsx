import { createFileRoute, Outlet, useLocation, useMatch } from "@tanstack/solid-router";
import { createEffect, createSignal, onSettled, Show } from "solid-js";
import { LandingPage } from "../components/landing/LandingPage";
import { ReferralPage } from "../components/landing/ReferralPage";
import { clearHistoryReferralCode, readHistoryReferralCode, referralCodeFromHistoryState } from "../lib/marketing-tags";
import {
  loadReferralLanding,
  type ReferralLanding,
  referralSearch,
  rememberClientReferralLanding,
} from "../lib/referral-landing";

const PAGE_ROUTES = [
  "/_home/",
  "/_home/ar",
  "/_home/cs",
  "/_home/de",
  "/_home/es",
  "/_home/fr",
  "/_home/he",
  "/_home/id",
  "/_home/it",
  "/_home/ja",
  "/_home/ko",
  "/_home/nl",
  "/_home/pl",
  "/_home/pt",
  "/_home/ru",
  "/_home/th",
  "/_home/tr",
  "/_home/uz",
  "/_home/zh",
] as const;

export const Route = createFileRoute("/_home")({
  validateSearch: referralSearch,
  loaderDeps: ({ search }) => ({ ref: search.ref ?? readHistoryReferralCode() }),
  loader: ({ location }) =>
    loadReferralLanding(referralSearch(location.search).ref ?? referralCodeFromHistoryState(location.state)),
  component: HomeLayout,
});

function HomeLayout() {
  const location = useLocation();
  const pages = PAGE_ROUTES.map((from) => useMatch({ from, shouldThrow: false, select: (match) => match.loaderData }));
  const page = () => pages.map((match) => match()).find((data) => data !== undefined);
  const referral = Route.useLoaderData();
  const initial = referral();
  if (initial) rememberClientReferralLanding(initial);
  const [reloaded, setReloaded] = createSignal<ReferralLanding | null>(null);

  createEffect(
    () => referral(),
    (loaded) => {
      if (loaded) rememberClientReferralLanding(loaded);
    },
  );

  const currentReferralCode = () => {
    const current = location();
    return referralSearch(current.search).ref ?? referralCodeFromHistoryState(current.state);
  };

  onSettled(() => {
    if (referral()) return;
    const code = currentReferralCode();
    if (!code) return;
    void loadReferralLanding(code).then(
      (loaded) => {
        if (loaded) setReloaded(loaded);
        else clearHistoryReferralCode(window);
      },
      () => undefined,
    );
  });

  const activeReferral = () => {
    const code = currentReferralCode();
    if (!code) return null;
    const loaded = referral();
    if (loaded?.invite.code === code) return loaded;
    const restored = reloaded();
    return restored?.invite.code === code ? restored : null;
  };

  return (
    <>
      <Show when={page()}>
        {(data) => (
          <Show when={activeReferral()} keyed fallback={<LandingPage text={data().text} />}>
            {(landing) => (
              <ReferralPage
                text={data().text.referral}
                invite={landing.invite}
                offer={landing.offer}
                lang={data().lang}
                locale={data().locale}
              />
            )}
          </Show>
        )}
      </Show>
      <Outlet />
    </>
  );
}
