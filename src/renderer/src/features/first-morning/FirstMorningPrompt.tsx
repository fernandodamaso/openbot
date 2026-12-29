import { useText } from "@openbot/ui/text";
import { createEffect, createMemo, createSignal, Loading, Show, untrack } from "solid-js";
import { actionToast } from "../../action-toast";
import { usePlatform } from "../../platform";
import { chatPromptFits } from "../conversation/chat-prompt-fits";
import { QuestionPromptBubble } from "../conversation/conversation-cards";
import { useConversationViewScope } from "../conversation/conversation-scope";
import { localTimeZone } from "../conversation/routine-summary";
import { firstRunQuestion } from "../onboarding/first-run-profile";
import type { FirstMorningController } from "./first-morning-controller";
import { firstMorningPlan, lastMorning } from "./first-morning-plan";

interface FirstMorningChoice {
  label: string;
  run: (source: HTMLElement | null) => Promise<void> | void;
}

export interface FirstMorningPromptProps {
  morning: FirstMorningController;
  onKeepAwake?: (() => void) | undefined;
  onConnectPhone?: ((source: HTMLElement | null) => void) | undefined;
}

export function FirstMorningPrompt(props: FirstMorningPromptProps) {
  const { t, format, errorMessage } = useText();
  const view = useConversationViewScope();
  const { appFocused } = usePlatform();
  const [offeredAt, setOfferedAt] = createSignal(new Date());
  const visible = () => props.morning.card() !== undefined && !view.props.activeTurnId && chatPromptFits(view);

  createEffect(visible, (shown) => {
    if (shown) props.morning.shown();
  });

  function moment(at: Date, timeZone: string): string {
    return format.date(at, {
      weekday: "long",
      month: "long",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZone,
    });
  }

  function day(at: Date, timeZone: string): string {
    return format.date(at, { weekday: "long", month: "long", day: "numeric", timeZone });
  }

  function hostLine(): string {
    const server = props.morning.server();
    if (!server || server.hosted) return "";
    return server.kind === "local"
      ? t("onboarding.chat.morning.local")
      : t("onboarding.chat.morning.remote", { server: server.name });
  }

  function openTime(): void {
    const planned = props.morning.planned();
    if (!planned) return;
    props.morning.trackChoice("changed_time");
    view.openRoutineSettings({ routineId: planned.id, name: planned.name });
  }

  function keepAwake(run: () => void): void {
    props.morning.trackChoice("keep_awake");
    run();
  }

  function connectPhone(run: (source: HTMLElement | null) => void, source: HTMLElement | null): void {
    props.morning.trackChoice("phone");
    run(source);
  }

  const offer = createMemo(() => {
    const now = offeredAt();
    const plan = firstMorningPlan(now, localTimeZone());
    const { firstRunAt, timezone, schedule, endsAt } = plan;
    const last = lastMorning(schedule, timezone, now, endsAt);
    const choices: FirstMorningChoice[] = [
      { label: t("onboarding.chat.morning.yes"), run: () => props.morning.accept(plan) },
      { label: t("onboarding.chat.phone.no"), run: props.morning.decline },
    ];
    return {
      firstRunAt,
      title: t("onboarding.chat.morning.question"),
      detail: [
        t("onboarding.chat.morning.detail", {
          when: moment(new Date(firstRunAt), timezone),
          last: last ? day(last, timezone) : "",
        }),
        hostLine(),
      ],
      choices,
    };
  });

  function renewPassedOffer(): void {
    const now = new Date();
    if (Date.parse(untrack(offer).firstRunAt) <= now.getTime()) setOfferedAt(now);
  }

  createEffect(
    () => offer().firstRunAt,
    (firstRunAt) => {
      const timer = setTimeout(renewPassedOffer, Math.max(0, Date.parse(firstRunAt) - Date.now()) + 1_000);
      return () => clearTimeout(timer);
    },
  );
  createEffect(appFocused, (focused) => {
    if (focused) renewPassedOffer();
  });

  const confirmation = createMemo(() => {
    const planned = props.morning.planned();
    const connect = props.onConnectPhone;
    const stayAwake = props.onKeepAwake;
    const choices: FirstMorningChoice[] = [
      { label: t("onboarding.chat.morning.ok"), run: props.morning.confirm },
      ...(connect
        ? [
            {
              label: t("onboarding.chat.morning.phone"),
              run: (source: HTMLElement | null) => connectPhone(connect, source),
            },
          ]
        : []),
      ...(stayAwake ? [{ label: t("settings.keepAwake.title"), run: () => keepAwake(stayAwake) }] : []),
      { label: t("onboarding.chat.morning.time"), run: openTime },
      ...(planned?.offersWeekly
        ? [{ label: t("onboarding.chat.morning.weekly"), run: props.morning.changeToWeekly }]
        : []),
      { label: t("onboarding.chat.morning.undo"), run: props.morning.undo },
    ];
    return {
      title: planned?.endMissing
        ? t("onboarding.chat.morning.endMissing")
        : planned?.next
          ? t("onboarding.chat.morning.done", { when: moment(planned.next, planned.timezone) })
          : t("onboarding.chat.morning.saved"),
      detail: [
        planned?.last
          ? t("onboarding.chat.morning.end", {
              date: day(planned.last, planned.timezone),
            })
          : "",
        hostLine(),
      ],
      choices,
    };
  });

  const content = () => (props.morning.card() === "confirming" ? confirmation() : offer());
  const questions = createMemo(() => {
    const { title, detail, choices } = content();
    return firstRunQuestion("morning", title, choices, { detail: detail.filter(Boolean).join(" ") });
  });

  async function answer(answers: Record<string, string[]>): Promise<boolean> {
    if (!visible()) return false;
    const label = answers.morning?.[0];
    if (!label) {
      if (props.morning.card() === "offered") props.morning.decline();
      else props.morning.confirm();
      view.setComposerFocusRequest((request) => request + 1);
      return true;
    }
    const choice = content().choices.find((item) => item.label === label);
    if (!choice) return false;
    const source = document.activeElement;
    try {
      await choice.run(source instanceof HTMLElement ? source : null);
      return true;
    } catch (caught) {
      const failure = t("onboarding.chat.morning.failed");
      actionToast.error(failure, { description: errorMessage(caught, t("onboarding.chat.morning.retry")) });
      return false;
    }
  }

  return (
    <Show when={visible()}>
      <Loading>
        <div class="first-chat-prompt">
          <QuestionPromptBubble
            questions={questions()}
            allowCustomAnswer={false}
            elementRef={view.setRequiredInteractionElement}
            plainText
            resetOnSubmit
            onSubmit={answer}
            onOpenLink={(url) => void view.openExternalMessageUrl(url)}
          />
        </div>
      </Loading>
    </Show>
  );
}
