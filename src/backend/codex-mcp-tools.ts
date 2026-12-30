import { type DynamicRecord, isDynamicRecord, isString } from "@openbot/contracts/runtime-values";

export interface CodexLeftOutTools {
  readonly refused: readonly string[];
  readonly appOnly: readonly string[];
  readonly othersWork: boolean;
}

const TYPES: ReadonlySet<unknown> = new Set(["string", "number", "boolean", "integer", "object", "array", "null"]);
const COMPOSITIONS = ["anyOf", "oneOf", "allOf"] as const;
const DEFINITIONS = ["$defs", "definitions"] as const;
const KEPT_WITHOUT_TYPE = [
  "$ref",
  ...COMPOSITIONS,
  "properties",
  "required",
  "additionalProperties",
  "items",
  "prefixItems",
  "enum",
  "const",
  "format",
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "multipleOf",
] as const;
const DEFINITION_REF = /^#\/(\$defs|definitions)\/([^/]+)/u;

export function codexLeftOutTools(tools: readonly DynamicRecord[]): CodexLeftOutTools {
  const refused: string[] = [];
  const appOnly: string[] = [];
  for (const tool of tools) {
    if (!isString(tool.name)) continue;
    if (!isMcpToolForModel(tool)) appOnly.push(tool.name);
    else if (isDynamicRecord(tool.inputSchema) && !codexReadsInputSchema(tool.inputSchema)) refused.push(tool.name);
  }
  return { refused, appOnly, othersWork: tools.length > refused.length + appOnly.length };
}

export function isMcpToolForModel({ _meta: meta }: DynamicRecord): boolean {
  const ui = isDynamicRecord(meta) ? meta.ui : undefined;
  const visibility = isDynamicRecord(ui) ? ui.visibility : undefined;
  return !Array.isArray(visibility) || visibility.includes("model");
}

function codexReadsInputSchema({ $defs, definitions, ...root }: DynamicRecord): boolean {
  const tables: DynamicRecord = { $defs, definitions };
  const followed = new Set<string>();

  const readsAll = (value: unknown, follows: boolean) =>
    isUnset(value) || (Array.isArray(value) && value.every((schema) => reads(schema, follows)));
  const readsEach = (value: unknown, follows: boolean) =>
    isUnset(value) || (isDynamicRecord(value) && Object.values(value).every((schema) => reads(schema, follows)));
  const readsDefinition = (ref: string) => {
    const [, table, name] = DEFINITION_REF.exec(ref) ?? [];
    if (table === undefined || name === undefined || followed.has(`${table}/${name}`)) return true;
    followed.add(`${table}/${name}`);
    const definitionsOfTable = tables[table];
    return (
      !isDynamicRecord(definitionsOfTable) ||
      !Object.hasOwn(definitionsOfTable, name) ||
      reads(definitionsOfTable[name], true)
    );
  };

  function reads(schema: unknown, follows: boolean): boolean {
    if (typeof schema === "boolean") return true;
    if (!isDynamicRecord(schema)) return false;
    if (!keepsFields(schema)) return true;
    const { $ref: ref, required, minItems } = schema;
    return (
      (isUnset(ref) || (isString(ref) && (!follows || readsDefinition(ref)))) &&
      (isUnset(schema.description) || isString(schema.description)) &&
      (isUnset(schema.encrypted) || typeof schema.encrypted === "boolean") &&
      (isUnset(schema.enum) || Array.isArray(schema.enum) || "const" in schema) &&
      (isUnset(minItems) || (Number.isInteger(minItems) && Number(minItems) >= 0)) &&
      (isUnset(required) || (Array.isArray(required) && required.every(isString))) &&
      (isUnset(schema.items) || reads(schema.items, follows)) &&
      (isUnset(schema.additionalProperties) || reads(schema.additionalProperties, follows)) &&
      readsEach(schema.properties, follows) &&
      COMPOSITIONS.every((key) => readsAll(schema[key], follows)) &&
      DEFINITIONS.every((key) => !isDynamicRecord(schema[key]) || readsEach(schema[key], false))
    );
  }

  return reads(root, true);
}

function keepsFields(schema: DynamicRecord): boolean {
  return [schema.type].flat().some((type) => TYPES.has(type)) || KEPT_WITHOUT_TYPE.some((key) => key in schema);
}

function isUnset(value: unknown): value is null | undefined {
  return value === undefined || value === null;
}
