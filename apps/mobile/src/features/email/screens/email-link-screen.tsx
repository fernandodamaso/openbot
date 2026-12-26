import type { EmailLink } from "@openbot/contracts/email-links";
import { useLocalSearchParams } from "expo-router";
import { openBrowserAsync } from "expo-web-browser";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { showFailureAlert } from "@/features/analytics/failure-reports";
import { EmailStatusNote } from "@/features/email/components/email-status-note";
import { useEmailAccess } from "@/features/email/hooks/use-email-access";
import { useEmailMailbox, useMailboxState } from "@/features/email/hooks/use-email-mailbox";
import { replaceWithThreadPage } from "@/features/email/model/email-routes";
import { forgetIncomingLink, readIncomingLink } from "@/features/links/model/incoming-links";
import { useMobileWorkspace } from "@/features/workspace/context/mobile-workspace-context";
import { useText } from "@/shared/lib/text";
import { Link2Off, Mail } from "@/shared/ui/icons";

export function EmailLinkScreen() {
  const { request } = useLocalSearchParams<{ request?: string }>();
  return <EmailLinkContent key={request ?? "invalid"} request={request} />;
}

function EmailLinkContent({ request }: { request?: string }) {
  const { t } = useText();
  const insets = useSafeAreaInsets();
  const [incoming] = useState(() => readIncomingLink(request));
  useEffect(() => {
    forgetIncomingLink(request);
  }, [request]);
  return (
    <View
      className="flex-1 justify-center bg-sheet"
      style={{
        paddingTop: insets.top,
        paddingBottom: insets.bottom,
        paddingLeft: insets.left,
        paddingRight: insets.right,
      }}
    >
      {incoming.kind === "email" ? (
        <LinkedEmail link={incoming.link} url={incoming.url} />
      ) : (
        <EmailStatusNote icon={Link2Off} body={t("mobile.link.unavailable.description")} />
      )}
    </View>
  );
}

function LinkedEmail({ link, url }: { link: EmailLink; url: string }) {
  const { t } = useText();
  const { servers, serverDirectoryState, selectServer, knownServerChecks } = useMobileWorkspace();
  const access = useEmailAccess(link.serverId);
  const [failed, setFailed] = useState(false);
  const server = servers.find((item) => item.id === link.serverId);
  const known = server !== undefined;
  const selected = useRef(false);
  useEffect(() => {
    if (!known || selected.current) return;
    selected.current = true;
    selectServer(link.serverId);
  }, [known, link.serverId, selectServer]);
  const unreachable = server
    ? server.state === "offline" || server.state === "error"
    : serverDirectoryState !== "loading";
  const opens = access.available && access.links;
  const linksUnsupported =
    access.online && knownServerChecks(link.serverId)?.canOpenEmailLinks(link.serverId) === false;
  const refused = access.disabled || access.unreadable || linksUnsupported;
  const action = {
    label: t("mobile.link.email.browser"),
    onPress: () => {
      void openBrowserAsync(url).catch((cause: unknown) => {
        showFailureAlert(cause, "other", t("mobile.link.email.openFailed"));
      });
    },
  };
  if (failed || refused || (unreachable && !opens))
    return <EmailStatusNote icon={Mail} body={t("mobile.link.email.description")} action={action} />;
  return (
    <>
      <EmailStatusNote loading action={action} />
      {opens ? <LinkedThreadOpener link={link} onFailed={() => setFailed(true)} /> : null}
    </>
  );
}

function LinkedThreadOpener({ link, onFailed }: { link: EmailLink; onFailed: () => void }) {
  const { mailbox, host, overviewQuery } = useEmailMailbox(link.serverId);
  const ready = useMailboxState(mailbox, (state) => state.overview !== null) && host !== null;
  const unreadable = overviewQuery.isError && !ready;
  const started = useRef(false);
  const mounted = useRef(true);
  const fail = useRef(onFailed);
  fail.current = onFailed;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (unreadable) fail.current();
  }, [unreadable]);
  useEffect(() => {
    if (!ready || started.current) return;
    started.current = true;
    void mailbox
      .openLink(link.accountId, link.messageId)
      .catch(() => null)
      .then((key) => {
        if (!mounted.current) return;
        if (key) replaceWithThreadPage(link.serverId, link.accountId, key);
        else fail.current();
      });
  }, [ready, mailbox, link]);
  return null;
}
