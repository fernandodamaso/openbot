import { STILL_ICONS_ATTRIBUTE } from "@openbot/ui/document-rendering";
import { EASE_OUT } from "@openbot/ui/spring-motion";
import { prefersReducedMotion } from "@openbot/ui/utils";

const ENTER_DURATION = 260;
const ENTER_STEP = 30;
const ENTER_STEPS = 7;
const ENTER_DISTANCE = 16;

export type SwitchDirection = "down" | "up";

export function playViewEnter(panel: Element, direction: SwitchDirection): void {
  if (prefersReducedMotion()) return;
  const cards = [...panel.querySelectorAll("[data-dashboard-card]")];
  const shown = cards.length > 0 ? cards : [...panel.querySelectorAll(".dashboard-doc, .dashboard-empty")].slice(0, 1);
  const distance = direction === "down" ? ENTER_DISTANCE : -ENTER_DISTANCE;
  shown.forEach((element, index) => {
    element.animate(
      [
        { opacity: 0, transform: `translateY(${distance}px) scale(0.985)` },
        { opacity: 1, transform: "none" },
      ],
      {
        duration: ENTER_DURATION,
        delay: Math.min(index, ENTER_STEPS) * ENTER_STEP,
        easing: EASE_OUT,
        fill: "backwards",
      },
    );
  });
}

export function playIconMotion(row: Element): void {
  if (prefersReducedMotion() || document.documentElement.hasAttribute(STILL_ICONS_ATTRIBUTE)) return;
  row.querySelector(".library-row-icon > svg")?.setAttribute("data-jiggling", "");
}
