import type { McpServerConfig } from "@openbot/contracts/ipc";
import { mcpModelTextValues, mcpSecretValues } from "./mcp-redaction";

export class McpHandoffLog {
  readonly #names = new Set<string>();
  readonly #values = new Set<string>();
  readonly #modelTextValues = new Set<string>();
  #valuesRevision = 0;
  #modelTextRevision = 0;

  record(configs: readonly McpServerConfig[]): McpServerConfig[] {
    for (const config of configs) this.#names.add(config.name);
    for (const value of mcpSecretValues(configs)) this.#addValue(value);
    for (const value of mcpModelTextValues(configs)) this.#addModelTextValue(value);
    return [...configs];
  }

  recordSecret(value: string): void {
    if (value.length < 4) return;
    this.#addValue(value);
    this.#addModelTextValue(value);
  }

  #addValue(value: string): void {
    if (this.#values.has(value)) return;
    this.#values.add(value);
    this.#valuesRevision += 1;
  }

  #addModelTextValue(value: string): void {
    if (this.#modelTextValues.has(value)) return;
    this.#modelTextValues.add(value);
    this.#modelTextRevision += 1;
  }

  valuesRevision(): number {
    return this.#valuesRevision;
  }

  modelTextRevision(): number {
    return this.#modelTextRevision;
  }

  names(): string[] {
    return [...this.#names];
  }

  values(): string[] {
    return [...this.#values];
  }

  modelTextValues(): string[] {
    return [...this.#modelTextValues];
  }
}
