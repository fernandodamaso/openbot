import { isDynamicRecord } from "./runtime-values";

export function handoffReceipt(id: string): { received: string } {
  return { received: id };
}

export function isHandoffReceipt(value: unknown, id: string): boolean {
  return isDynamicRecord(value) && value.received === id;
}
