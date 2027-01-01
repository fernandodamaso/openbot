import { isCount, isIdentifier } from "./ipc-bounded-values";
import type { ConversationPageInfo } from "./ipc-conversations";
import { type DynamicRecord, isBoolean, isDynamicRecord, isNumber, isString } from "./runtime-values";

export function invalid(label: string): never {
  throw new Error(`Invalid ${label}.`);
}

export function decodeRecord(value: unknown, label: string): DynamicRecord {
  if (!isDynamicRecord(value)) invalid(label);
  return value;
}

export function decodeExactRecord(value: unknown, names: readonly string[], label: string): DynamicRecord {
  if (!isDynamicRecord(value) || Object.keys(value).some((key) => !names.includes(key))) invalid(label);
  return value;
}

export function decodeIdentifier(value: unknown, label: string): string {
  if (!isIdentifier(value)) invalid(label);
  return value;
}

export function decodeBoundedText(value: unknown, limit: number, label: string): string {
  if (!isString(value) || value.length === 0 || value.length > limit) invalid(label);
  return value;
}

export function decodeOneOf<const Value extends string>(
  value: unknown,
  values: readonly Value[],
  label: string,
): Value {
  return values.find((candidate) => candidate === value) ?? invalid(label);
}

export function decodeCount(value: unknown, label: string): number {
  if (!isCount(value)) invalid(label);
  return value;
}

export function decodeFinite(value: unknown, label: string): number {
  if (!isNumber(value) || !Number.isFinite(value)) invalid(label);
  return value;
}

export function decodeTime(value: unknown, label: string): string {
  if (!isString(value) || value.length > 64 || Number.isNaN(Date.parse(value))) invalid(label);
  return value;
}

export function requiredString(record: DynamicRecord, field: string): string {
  const value = record[field];
  if (!isString(value)) throw new Error(`Invalid ${field}.`);
  return value;
}

export function requiredNumber(record: DynamicRecord, field: string): number {
  const value = record[field];
  if (!isNumber(value)) throw new Error(`Invalid ${field}.`);
  return value;
}

export function requiredBoolean(record: DynamicRecord, field: string): boolean {
  const value = record[field];
  if (!isBoolean(value)) throw new Error(`Invalid ${field}.`);
  return value;
}

export function nullableBoolean(record: DynamicRecord, field: string): boolean | null {
  const value = record[field];
  if (value === null || isBoolean(value)) return value;
  throw new Error(`Invalid ${field}.`);
}

export function nullableString(record: DynamicRecord, field: string): string | null {
  const value = record[field];
  if (value === null || isString(value)) return value;
  throw new Error(`Invalid ${field}.`);
}

export function nullableNumber(record: DynamicRecord, field: string): number | null {
  const value = record[field];
  if (value === null || isNumber(value)) return value;
  throw new Error(`Invalid ${field}.`);
}

export function optionalHistoryExtent(
  record: DynamicRecord,
): Pick<ConversationPageInfo, "olderCount" | "oldestAt" | "dates"> {
  const { olderCount, oldestAt, dates } = record;
  if (olderCount !== undefined && !(isNumber(olderCount) && Number.isSafeInteger(olderCount) && olderCount >= 0)) {
    throw new Error("Invalid olderCount.");
  }
  if (oldestAt !== undefined && !isString(oldestAt)) throw new Error("Invalid oldestAt.");
  return {
    ...(olderCount === undefined ? {} : { olderCount }),
    ...(oldestAt === undefined ? {} : { oldestAt }),
    ...(dates === undefined
      ? {}
      : {
          dates: decodeList(dates, "history dates", (date) => ({
            at: requiredString(date, "at"),
            messageId: requiredString(date, "messageId"),
          })),
        }),
  };
}

export function decodeList<T>(value: unknown, label: string, decodeItem: (item: DynamicRecord) => T): T[] {
  if (!Array.isArray(value)) throw new Error(`Invalid ${label}.`);
  return value.map((item) => decodeItem(decodeRecord(item, label)));
}

export function guardedDecoder<T>(guard: (value: unknown) => value is T, label: string): (value: unknown) => T {
  return (value) => {
    if (!guard(value)) throw new Error(`Invalid ${label}.`);
    return value;
  };
}

export function guardedListDecoder<T>(guard: (value: unknown) => value is T, label: string): (value: unknown) => T[] {
  return (value) => {
    if (!Array.isArray(value) || !value.every(guard)) throw new Error(`Invalid ${label}.`);
    return value;
  };
}

export function parsedDecoder<T extends object>(
  parse: (value: unknown) => T | null,
  label: string,
): (value: unknown) => T {
  return (value) => {
    const parsed = parse(value);
    if (!parsed) throw new Error(`Invalid ${label}.`);
    return parsed;
  };
}

export function emptyDecoder(message: string): (value: unknown) => undefined {
  return (value) => {
    if (value !== undefined && value !== null) throw new Error(message);
    return undefined;
  };
}
