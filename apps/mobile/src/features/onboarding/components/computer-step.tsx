import { Typography } from "heroui-native";
import { useThemeColor } from "heroui-native/hooks";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, AppState, Pressable, View } from "react-native";
import Animated from "react-native-reanimated";
import { mobileAnalytics } from "@/features/analytics/mobile-analytics";
import { requestComputerLinkEmail } from "@/features/auth/api/mobile-auth";
import { useMobileSession } from "@/features/auth/context/mobile-session-context";
import { copyToClipboard } from "@/features/chat/components/use-copy-message";
import { OnboardingPillButton } from "@/features/onboarding/components/onboarding-buttons";
import {
  glassAfter,
  type OnboardingMotion,
  popEntering,
  STAGGER_MS,
} from "@/features/onboarding/components/onboarding-motion";
import { StepHeader, StepScroll } from "@/features/onboarding/components/onboarding-parts";
import { DOWNLOAD_URL } from "@/features/quick-actions/model/share-app";
import { useMobileWorkspace } from "@/features/workspace/context/mobile-workspace-context";
import type { MobileServer } from "@/features/workspace/model/workspace-types";
import { haptics } from "@/shared/lib/haptics";
import { useMobileFeature } from "@/shared/lib/mobile-features";
import { useText } from "@/shared/lib/text";
import { Check, Copy, Mail, RefreshCw } from "@/shared/ui/icons";

const DOWNLOAD_LINK_TEXT = DOWNLOAD_URL.replace("https://", "");

const EMAIL_REST_MS = 30_000;

type EmailState = "idle" | "sending" | "sent" | "rate_limited" | "failed";
type CheckState = "idle" | "checking" | "not_found" | "failed";

function offlineComputer(servers: readonly MobileServer[]): MobileServer | null {
  return servers.find((server) => server.role === "owner" && !server.hosted && server.state !== "online") ?? null;
}

export function ComputerStep({ motion, connecting }: { motion: OnboardingMotion; connecting: MobileServer | null }) {
  const { t } = useText();
  const { session, signOut } = useMobileSession();
  const { servers, refreshServers, serverListOutdated } = useMobileWorkspace();
  const emailsLink = useMobileFeature(session?.apiUrl ?? "", "computerLinkEmail");
  const muted = String(useThemeColor("muted"));
  const address = session?.user.email ?? "";
  const [copied, setCopied] = useState(false);
  const [email, setEmail] = useState<EmailState>("idle");
  const [emailResting, setEmailResting] = useState(false);
  const [check, setCheck] = useState<CheckState>("idle");
  const serversRef = useRef(servers);
  serversRef.current = servers;

  useEffect(() => {
    if (!emailResting) return;
    const timer = setTimeout(() => setEmailResting(false), EMAIL_REST_MS);
    return () => clearTimeout(timer);
  }, [emailResting]);

  useEffect(() => {
    let away = false;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "background") away = true;
      if (state !== "active" || !away) return;
      away = false;
      serverListOutdated();
    });
    return () => subscription.remove();
  }, [serverListOutdated]);

  const copy = async () => {
    const done = await copyToClipboard(DOWNLOAD_URL, "mobile.browser.notice.copyLinkFailed", t);
    setCopied(done);
    mobileAnalytics.track("computer_setup_action", { action: "link_copied", result: done ? "succeeded" : "failed" });
  };

  const sendEmail = async () => {
    if (!session || email === "sending" || emailResting) return;
    void haptics.selection();
    setEmail("sending");
    const result = await requestComputerLinkEmail(session).catch(() => "failed" as const);
    setEmail(result);
    setEmailResting(result === "sent");
    void haptics.notification(result === "sent" ? "success" : "warning");
    mobileAnalytics.track("computer_setup_action", {
      action: "link_emailed",
      result: result === "sent" ? "succeeded" : result,
    });
  };

  const checkNow = useCallback(async () => {
    void haptics.selection();
    setCheck("checking");
    try {
      await refreshServers();
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const listed = serversRef.current.length > 0;
      setCheck(listed ? "idle" : "not_found");
      mobileAnalytics.track("computer_setup_action", {
        action: "checked",
        result: !listed
          ? "not_found"
          : serversRef.current.some((server) => server.state === "online")
            ? "succeeded"
            : "offline",
      });
    } catch {
      setCheck("failed");
      mobileAnalytics.track("computer_setup_action", { action: "checked", result: "failed" });
    }
  }, [refreshServers]);

  const explainOtherAccount = () => {
    mobileAnalytics.track("computer_setup_action", { action: "other_account" });
    Alert.alert(
      t("mobile.onboarding.computer.otherAccountTitle"),
      t("mobile.onboarding.server.computerSteps"),
      [
        { text: t("common.cancel"), style: "cancel" },
        {
          text: t("mobile.onboarding.server.signOut"),
          style: "destructive",
          onPress: () => void signOut().catch(() => undefined),
        },
      ],
      { cancelable: true },
    );
  };

  const offline = connecting ? null : offlineComputer(servers);
  const status = connecting
    ? t("mobile.onboarding.server.connecting", { name: connecting.name })
    : offline
      ? t("mobile.agent.home.waitingOwnerBody", { name: offline.name })
      : check === "not_found"
        ? t("mobile.onboarding.computer.notFound")
        : check === "failed"
          ? t("mobile.onboarding.computer.checkFailed")
          : t("mobile.onboarding.computer.waiting");
  const emailNote =
    email === "sent"
      ? t("mobile.onboarding.computer.emailSent", { email: address })
      : email === "rate_limited"
        ? t("error.auth.computerLinkLimit")
        : email === "failed"
          ? t("error.auth.computerLinkFailed")
          : null;
  const steps = [
    t("mobile.onboarding.computer.stepInstall", { link: DOWNLOAD_LINK_TEXT }),
    t("mobile.onboarding.computer.stepSignIn", { email: address }),
    t("mobile.onboarding.computer.stepReturn"),
  ];

  return (
    <StepScroll>
      <StepHeader
        title={t("mobile.onboarding.computer.title")}
        body={t("mobile.onboarding.computer.body")}
        motion={motion}
      />
      <View className="gap-4">
        {steps.map((text, index) => (
          <Animated.View
            key={text}
            entering={popEntering(motion, STAGGER_MS * (3 + index))}
            className="flex-row items-center gap-3"
          >
            <View className="size-9 items-center justify-center rounded-full bg-control">
              <Typography.Paragraph type="body-sm" className="font-semibold">
                {index + 1}
              </Typography.Paragraph>
            </View>
            <Typography.Paragraph className="min-w-0 flex-1">{text}</Typography.Paragraph>
          </Animated.View>
        ))}
      </View>
      <View className="gap-2">
        <View className="flex-row flex-wrap gap-2">
          <OnboardingPillButton
            label={copied ? t("common.copied") : t("mobile.server.members.copyLink")}
            icon={copied ? Check : Copy}
            appearDelay={glassAfter(STAGGER_MS * 6)}
            onPress={() => void copy()}
          />
          {emailsLink ? (
            <OnboardingPillButton
              label={
                email === "sending"
                  ? t("mobile.onboarding.computer.emailSending")
                  : t("mobile.onboarding.computer.email")
              }
              icon={Mail}
              disabled={email === "sending" || emailResting}
              appearDelay={glassAfter(STAGGER_MS * 7)}
              onPress={() => void sendEmail()}
            />
          ) : null}
        </View>
        {emailNote ? (
          <Typography.Paragraph type="body-sm" accessibilityLiveRegion="polite" className="text-text-secondary">
            {emailNote}
          </Typography.Paragraph>
        ) : null}
      </View>
      <View className="gap-3 rounded-3xl bg-grouped p-4">
        <Typography.Paragraph accessibilityLiveRegion="polite">{status}</Typography.Paragraph>
        <View className="flex-row">
          <OnboardingPillButton
            label={t("mobile.onboarding.computer.check")}
            icon={RefreshCw}
            disabled={check === "checking"}
            onPress={() => void checkNow()}
          />
        </View>
      </View>
      <Pressable
        accessibilityRole="button"
        onPress={explainOtherAccount}
        className="min-h-11 justify-center self-start"
      >
        <Typography.Paragraph type="body-sm" style={{ color: muted, textDecorationLine: "underline" }}>
          {t("mobile.onboarding.computer.otherAccount")}
        </Typography.Paragraph>
      </Pressable>
    </StepScroll>
  );
}
