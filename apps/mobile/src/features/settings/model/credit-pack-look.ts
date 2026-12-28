import type { BillingCurrency } from "@openbot/contracts/billing";
import { CREDIT_PACK_INDEXES, type CreditStop, creditStopPrice } from "@openbot/contracts/credits";
import type { AppFormat } from "@openbot/i18n";
import { mixColor } from "@/shared/lib/mix-color";

export function creditColorStep(index: number): number {
  const last = CREDIT_PACK_INDEXES.length - 1;
  const next = CREDIT_PACK_INDEXES.findIndex((packIndex) => packIndex >= index);
  if (next === -1) return 1;
  const to = CREDIT_PACK_INDEXES[next];
  const from = CREDIT_PACK_INDEXES[next - 1];
  if (to === undefined || from === undefined || to === from) return next / last;
  return (next - 1 + (index - from) / (to - from)) / last;
}

type Rgb = readonly [number, number, number];

function parseHex(value: string): Rgb {
  const hex = value.trim().replace("#", "");
  const full =
    hex.length === 3
      ? hex
          .split("")
          .map((part) => part + part)
          .join("")
      : hex.slice(0, 6);
  const number = Number.parseInt(full, 16);
  if (Number.isNaN(number)) return [0, 0, 0];
  return [(number >> 16) & 255, (number >> 8) & 255, number & 255];
}

function mixTierColor(from: string, to: string, amount: number): string {
  return mixColor(from, to, amount) ?? from;
}

export function hexColor(value: string): `#${string}` | null {
  return value.startsWith("#") ? `#${value.slice(1)}` : null;
}

export function withAlpha(color: string, alpha: number): string {
  const [red, green, blue] = parseHex(color);
  return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
}

export interface CreditTierColors {
  basic: string;
  plus: string;
  max: string;
  light: string;
  ink: string;
}

export interface CreditPackPalette {
  tier: string;
  top: string;
  bottom: string;
  deep: string;
  panel: string;
  light: string;
  ink: string;
}

export function creditPackPalette(step: number, colors: CreditTierColors): CreditPackPalette {
  const tier =
    step <= 0.5
      ? mixTierColor(colors.basic, colors.plus, step * 2)
      : mixTierColor(colors.plus, colors.max, (step - 0.5) * 2);
  return {
    tier,
    top: mixTierColor(tier, colors.light, 0.28),
    bottom: mixTierColor(tier, colors.ink, 0.22),
    deep: mixTierColor(tier, colors.ink, 0.42),
    panel: withAlpha(mixTierColor(tier, colors.ink, 0.55), 0.45),
    light: colors.light,
    ink: colors.ink,
  };
}

export function formatMinorMoney(format: AppFormat, minor: number, currency: BillingCurrency): string {
  const whole = minor % 100 === 0;
  return format.number(minor / 100, {
    style: "currency",
    currency: currency.toUpperCase(),
    currencyDisplay: "narrowSymbol",
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  });
}

export function creditsPerUnit(stop: CreditStop, currency: BillingCurrency): number {
  const rate = (stop.credits * 100) / creditStopPrice(stop, currency);
  if (rate >= 10) return Math.round(rate);
  return Math.round(rate * 10) / 10;
}
