import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import { CRM_EVERY, CRM_LIMITS, CRM_METHODS } from "@openbot/contracts/ipc";
import { Effect } from "effect";
import { z } from "zod";
import type { CrmAgentOperations } from "../crm/crm-agent-view";
import { openBotToolFailure, openBotToolResult } from "./openbot-tool-result";
import { ToolOperationFailed, toolStep } from "./tool-operation";

const id = z.string().min(1).max(INPUT_LIMITS.identifier);
const cursor = z.string().min(1).max(256).describe("next of the last page");
const limit = z.number().int().min(1).max(100).optional();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u, "Use YYYY-MM-DD.");
const timestamp = z.string().min(1).max(64);
const amount = z.string().min(1).max(40);
const label = z.string().trim().min(1).max(CRM_LIMITS.label);
const text = z.string().max(CRM_LIMITS.text);
const method = z.enum(CRM_METHODS);
const every = z.enum(CRM_EVERY);
const currency = z.string().regex(/^[A-Za-z]{3}$/u, "Use an ISO 4217 code, such as EUR.");
const tags = z.array(z.string().trim().min(1).max(INPUT_LIMITS.identifier)).max(CRM_LIMITS.customerTags);

const customerFields = {
  name: z.string().trim().min(1).max(CRM_LIMITS.name).optional(),
  contactName: text.optional(),
  contactEmail: text.optional(),
  phone: text.optional(),
  billingEmail: text.optional(),
  domain: text.optional(),
  taxId: text.optional(),
  address: text.optional(),
  stripeCustomerId: text.optional(),
  notes: z.string().max(CRM_LIMITS.notes).optional(),
  status: z.string().trim().min(1).max(INPUT_LIMITS.identifier).optional(),
  ownerAgentId: id.nullable().optional(),
  method: method.nullable().optional(),
  currency: currency.optional(),
};

const changeSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("customer-create"),
    customer: z.strictObject({
      ...customerFields,
      name: z.string().trim().min(1).max(CRM_LIMITS.name),
      currency,
      tags: tags.optional(),
    }),
  }),
  z.strictObject({ kind: z.literal("customer-update"), customerId: id, patch: z.strictObject(customerFields) }),
  z.strictObject({ kind: z.literal("customer-tags"), customerId: id, tags }),
  z.strictObject({
    kind: z.literal("plan-create"),
    plan: z.strictObject({ customerId: id, name: label, amount, every, startsOn: date }),
  }),
  z.strictObject({
    kind: z.literal("plan-update"),
    planId: id,
    patch: z.strictObject({ name: label.optional(), amount: amount.optional(), every: every.optional() }),
  }),
  z.strictObject({ kind: z.literal("plan-end"), planId: id, endsOn: date }),
  z.strictObject({
    kind: z.literal("payment-create"),
    payment: z.strictObject({
      customerId: id,
      label,
      amount,
      dueOn: date,
      method: method.nullable().optional(),
      paidAt: timestamp.nullable().optional(),
    }),
  }),
  z.strictObject({
    kind: z.literal("payment-update"),
    paymentId: id,
    patch: z.strictObject({
      label: label.optional(),
      amount: amount.optional(),
      dueOn: date.optional(),
      method: method.nullable().optional(),
    }),
  }),
  z.strictObject({
    kind: z.literal("payment-paid"),
    paymentIds: z.array(id).min(1).max(CRM_LIMITS.paymentIds),
    paidAt: timestamp.nullable().describe("null: not paid"),
  }),
  z.strictObject({
    kind: z.literal("payment-split"),
    paymentId: id,
    parts: z
      .array(z.strictObject({ amount, dueOn: date }))
      .min(2)
      .max(CRM_LIMITS.splitParts),
  }),
]);

const findSchema = z.strictObject({
  query: z.string().trim().min(1).max(200).optional().describe("text or customer number"),
  status: z.string().trim().min(1).max(INPUT_LIMITS.identifier).optional().describe("id or label"),
  tag: z.string().trim().min(1).max(INPUT_LIMITS.identifier).optional().describe("id or label"),
  payment: z.enum(["late", "open", "paid-up"]).optional(),
  cursor: cursor.optional(),
  limit,
});
const customerSchema = z.strictObject({ customerId: id });
const paymentsSchema = z.strictObject({
  state: z.enum(["open", "late"]),
  customerId: id.optional(),
  cursor: cursor.optional(),
  limit,
});
const MAX_CHANGES = 50;
const proposeSchema = z.strictObject({
  changes: z.array(changeSchema).min(1).max(MAX_CHANGES),
  createMissingLabels: z.boolean().optional(),
  reason: z.string().trim().min(1).max(CRM_LIMITS.reason),
});

const advertisedObjectSchema = z.unknown().meta({ type: "object" });

const advertisedChangeSchema = z
  .object({
    kind: z.enum([
      "customer-create",
      "customer-update",
      "customer-tags",
      "plan-create",
      "plan-update",
      "plan-end",
      "payment-create",
      "payment-update",
      "payment-paid",
      "payment-split",
    ]),
    customer: advertisedObjectSchema.optional(),
    patch: advertisedObjectSchema.optional(),
    tags: z.array(z.string()).optional(),
    plan: advertisedObjectSchema.optional(),
    payment: advertisedObjectSchema.optional(),
    paymentIds: z.array(z.string()).optional(),
    parts: z.array(z.object({ amount: z.string(), dueOn: z.string() })).optional(),
  })
  .catchall(z.unknown());

const advertisedProposeSchema = z.strictObject({
  changes: z
    .array(advertisedChangeSchema)
    .describe(
      "By kind: customer-create{customer:{name,currency,contactName?,contactEmail?,phone?,billingEmail?,domain?,taxId?,address?,stripeCustomerId?,notes?,status?,ownerAgentId?,method?:stripe|transfer|crypto|paypal|cash,tags?}}, customer-update{customerId,patch}, customer-tags{customerId,tags}, plan-create{plan:{customerId,name,amount,every:month|quarter|year|once,startsOn}}, plan-update{planId,patch}, plan-end{planId,endsOn}, payment-create{payment:{customerId,label,amount,dueOn,method?,paidAt?}}, payment-update{paymentId,patch}, payment-paid{paymentIds,paidAt|null}, payment-split{paymentId,parts:[{amount,dueOn}]}.",
    ),
  createMissingLabels: z.boolean().optional(),
  reason: z.string(),
});

export const CRM_TOOL_DEFINITIONS = [
  {
    name: "crm_find",
    description:
      "Find CRM customers: id, number, name, status, tags, money due. No filter: also lists all statuses and tags. Private fields are hidden.",
    shape: findSchema.shape,
  },
  {
    name: "crm_customer",
    description:
      "Read one CRM customer: fields, plans, open and recent payments, recent activity. Amounts are decimal text with currency.",
    shape: customerSchema.shape,
  },
  {
    name: "crm_payments",
    description: "List open or late CRM payments, soonest due first.",
    shape: paymentsSchema.shape,
  },
  {
    name: "crm_propose",
    description:
      "Propose CRM changes (all or none): customers, tags, plans, payments. A person approves first; a trusted agent's customer changes apply at once. Rows with a source are read-only.",
    shape: proposeSchema.shape,
    advertisedSchema: advertisedProposeSchema,
  },
] as const;

export const CRM_TOOL_NAMES: ReadonlySet<string> = new Set(CRM_TOOL_DEFINITIONS.map((tool) => tool.name));

export const handleCrmTool = Effect.fn("CrmTools.handle")(function* (
  tool: string,
  args: unknown,
  crm: CrmAgentOperations | null,
  agentId: string,
  threadId: string | null,
  redact: (text: string) => string,
) {
  if (!CRM_TOOL_NAMES.has(tool)) return null;
  if (!crm) return yield* new ToolOperationFailed({ cause: new Error("The CRM is unavailable.") });

  const operation = Effect.gen(function* () {
    if (tool === "crm_find") {
      const input = yield* toolStep(() => findSchema.parse(args ?? {}));
      return openBotToolResult(yield* crm.agentFind(agentId, input));
    }
    if (tool === "crm_customer") {
      const input = yield* toolStep(() => customerSchema.parse(args));
      return openBotToolResult(yield* crm.agentCustomer(agentId, input.customerId));
    }
    if (tool === "crm_payments") {
      const input = yield* toolStep(() => paymentsSchema.parse(args));
      return openBotToolResult(yield* crm.agentPayments(agentId, input));
    }
    const input = yield* toolStep(() => proposeSchema.parse(args));
    const results = yield* crm.agentPropose(agentId, { ...input, threadId });
    return openBotToolResult({
      results,
      ...(results.some((result) => result.status === "pending")
        ? { next: "An owner or admin approves or rejects pending changes on the CRM page. Do not propose them again." }
        : {}),
    });
  });

  return yield* operation.pipe(
    Effect.catchTag("CrmError", (failure) => Effect.succeed(openBotToolFailure(redact(failure.message)))),
  );
});
