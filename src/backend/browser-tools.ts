import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import {
  BROWSER_TAKEOVER_REASONS,
  isNearRecipient,
  isNearRuleDomain,
  NEAR_WALLET_LIMITS,
  VAULT_CARD_LIMIT_MAX_CENTS,
  VAULT_CARD_PAYMENT_ITEM_LIMIT,
  VAULT_PASSWORD_LIMIT,
  VAULT_TEXT_LIMIT,
  type VaultContactFields,
} from "@openbot/contracts/ipc";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { TWO_STEP_KEY_LIMIT } from "@openbot/contracts/two-step-code";
import { UI_BLOCK_LIMITS, UI_VAULT_REQUEST_KINDS } from "@openbot/contracts/ui-blocks";
import { z } from "zod";
import { advertisedJsonSchema } from "./agent/advertised-json-schema";
import {
  BROWSER_FILL_FIELDS_MAX_FIELDS,
  BROWSER_FILL_FIELDS_MAX_TEXT_BYTES,
  BROWSER_FILL_FIELDS_MAX_TIMEOUT_MS,
} from "./browser-fill-fields";
import {
  BROWSER_ELEMENT_REF,
  CHROME_TAB_ELEMENT_REF,
  repairBrowserStep,
  repairBrowserToolInput,
} from "./browser-tool-input";
import { PASSWORD_MANAGER_BRAND_NAMES } from "./password-vault";

export const OPENBOT_BROWSER_NAMESPACE = "openbot_browser";

export const browserRefusesPasskeys = (platform: NodeJS.Platform = process.platform): boolean =>
  platform === "darwin" || platform === "linux";

const passkeysRefused = browserRefusesPasskeys();

const identifier = z.string().min(1).max(INPUT_LIMITS.identifier);
const requiredString = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .refine((value) => value.trim().length > 0);
const tabId = requiredString(INPUT_LIMITS.identifier);
const revision = z.number().int().nonnegative();
const elementRef = identifier
  .refine(
    (ref) => BROWSER_ELEMENT_REF.test(ref) || CHROME_TAB_ELEMENT_REF.test(ref),
    'Copy the full ref from the element line, for example "2:main:17" with revision 2, or "e2" on a Chrome tab.',
  )
  .describe("Ref e.g. 2:main:7");
const timeout = z.number().int().min(0).max(30_000).optional();
const image = z.enum(["auto", "always", "never"]).optional();
const nonBlankString = (max: number) => z.string().max(max).trim().min(1);
const modifiers = z
  .array(z.enum(["Alt", "Control", "Meta", "Shift"]))
  .min(1)
  .max(4)
  .optional();

const MAX_TARGET_NTH = 50;

const nth = z
  .number()
  .int()
  .min(0)
  .max(MAX_TARGET_NTH - 1)
  .exactOptional();

const browserTargetSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("ref"), ref: elementRef, revision: revision.describe("For kind=ref.") }),
  z.object({
    kind: z.literal("role"),
    role: nonBlankString(64),
    name: nonBlankString(500).exactOptional(),
    exact: z.boolean().exactOptional(),
    nth,
  }),
  z.object({ kind: z.literal("text"), text: nonBlankString(500), exact: z.boolean().exactOptional(), nth }),
  z.object({ kind: z.literal("css"), selector: nonBlankString(2_000), nth }),
  z.object({
    kind: z.literal("point"),
    x: z.number().min(0).max(INPUT_LIMITS.browserCoordinate),
    y: z.number().min(0).max(INPUT_LIMITS.browserCoordinate),
  }),
]);

const compactBrowserTargetSchema = z.object({
  kind: z.enum(["ref", "role", "text", "css", "point"]),
  ref: z.string().optional(),
  revision: revision.optional(),
  role: z.string().optional(),
  name: z.string().optional(),
  exact: z.boolean().optional(),
  text: z.string().optional(),
  selector: z.string().optional(),
  x: z.number().optional(),
  y: z.number().optional(),
  nth: z.number().int().optional(),
});

const compactTargetSummarySchema = z
  .object({ kind: z.enum(["ref", "role", "text", "css", "point"]) })
  .catchall(z.unknown())
  .describe(
    "Target: {kind:'ref',ref,revision} | {kind:'role',role,name?,exact?,nth?} | {kind:'text',text,exact?,nth?} | {kind:'css',selector,nth?} | {kind:'point',x,y}.",
  );

const sameTargetSchema = (description: string) =>
  z
    .object({ kind: z.enum(["ref", "role", "text", "css", "point"]).optional() })
    .catchall(z.unknown())
    .describe(description);

const vaultText = z.string().max(VAULT_TEXT_LIMIT).optional();

const vaultContactShape = {
  fullName: vaultText,
  address: vaultText.describe("Street."),
  address2: vaultText.describe("Apt/suite."),
  city: vaultText,
  region: vaultText.describe("State/province."),
  postalCode: vaultText,
  country: z
    .string()
    .regex(/^[A-Za-z]{2}$|^$/u)
    .optional()
    .describe("ISO alpha-2, e.g. US."),
  phone: vaultText,
  email: vaultText,
} satisfies { [Key in Exclude<keyof VaultContactFields, "label">]: z.ZodType };

function browserTool<const Name extends string, Shape extends z.ZodRawShape>(definition: {
  name: Name;
  description: string;
  shape: Shape;
  advertisedSchema?: z.ZodType;
}) {
  const schema = z.strictObject(definition.shape);
  return {
    ...definition,
    schema,
    parse(value: unknown) {
      const result = schema.safeParse(value);
      if (!result.success) throw new Error(`Invalid browser tool arguments: ${z.prettifyError(result.error)}`);
      return { tool: definition.name, args: result.data };
    },
  };
}

const legacyActionFields = {
  ref: identifier.optional(),
  text: z.string().max(INPUT_LIMITS.browserActionText).optional(),
  submit: z.boolean().optional(),
  key: z.string().max(128).optional(),
  deltaY: z.number().optional(),
};
const legacyActionSchema = z.discriminatedUnion("type", [
  z.object({ ...legacyActionFields, type: z.literal("click"), ref: tabId }),
  z.object({
    ...legacyActionFields,
    type: z.literal("type"),
    ref: tabId,
    text: requiredString(INPUT_LIMITS.browserActionText),
  }),
  z.object({ ...legacyActionFields, type: z.literal("key"), key: requiredString(32) }),
  z.object({ ...legacyActionFields, type: z.literal("scroll"), deltaY: z.number() }),
  z.object({ ...legacyActionFields, type: z.literal("back") }),
  z.object({ ...legacyActionFields, type: z.literal("forward") }),
  z.object({ ...legacyActionFields, type: z.literal("reload") }),
]);

const ACTION_RESULT = "Returns status; snapshot: true adds snapshot.";
const actionSnapshot = z.boolean().optional();
const targetAction = { tabId, target: browserTargetSchema, timeoutMs: timeout, snapshot: actionSnapshot };

const navigateFields = {
  url: requiredString(INPUT_LIMITS.browserUrl).optional(),
  direction: z.enum(["back", "forward", "reload"]).optional(),
  timeoutMs: timeout,
};
const clickFields = {
  target: browserTargetSchema,
  timeoutMs: timeout,
  button: z.enum(["left", "middle", "right"]).optional(),
  clickCount: z.number().int().min(1).max(2).optional(),
  modifiers,
};
const typeFields = {
  target: browserTargetSchema.optional(),
  timeoutMs: timeout,
  text: z.string().max(INPUT_LIMITS.browserActionText),
  mode: z.enum(["replace", "append"]).optional(),
  submit: z.boolean().optional(),
};
const fieldInput = z.strictObject({
  ref: identifier,
  text: z.string().max(BROWSER_FILL_FIELDS_MAX_TEXT_BYTES),
});

const fillFieldsTool = browserTool({
  name: "fill_fields",
  description:
    "Replace 1-16 main-frame text refs from one fresh snapshot (<=16 KiB UTF-8) and return snapshot. Never submits or fills password/code/card fields (use fill_card). Never auto-retry partial fills.",
  shape: {
    tabId,
    revision,
    fields: z
      .array(fieldInput)
      .min(1)
      .max(BROWSER_FILL_FIELDS_MAX_FIELDS)
      .superRefine((entries, context) => {
        const seen = new Set<string>();
        const utf8 = new TextEncoder();
        let total = 0;
        for (const { ref, text } of entries) {
          seen.add(ref);
          total += utf8.encode(text).length;
        }
        if (seen.size !== entries.length) context.addIssue({ code: "custom", message: "Duplicate field refs." });
        if (total > BROWSER_FILL_FIELDS_MAX_TEXT_BYTES) {
          context.addIssue({ code: "custom", message: "Combined field text exceeds 16 KiB UTF-8." });
        }
      }),
    timeoutMs: z.number().int().min(1).max(BROWSER_FILL_FIELDS_MAX_TIMEOUT_MS).optional(),
  },
});
const pressFields = { key: requiredString(128), target: browserTargetSchema.optional(), timeoutMs: timeout };
const hoverFields = { target: browserTargetSchema, timeoutMs: timeout };
const scrollFields = {
  target: browserTargetSchema.optional(),
  deltaX: z.number().min(-100_000).max(100_000).optional(),
  deltaY: z.number().min(-100_000).max(100_000).optional(),
  timeoutMs: timeout,
};
const selectOptionFields = { ...hoverFields, values: z.array(z.string().max(1_000)).min(1).max(100) };
const fillDateFields = {
  ...hoverFields,
  date: requiredString(32),
  format: requiredString(64).optional(),
  commit: z.enum(["none", "keyboard"]).optional(),
  blur: z.enum(["none", "tab", "blur"]).optional(),
};
const setCheckedFields = { ...hoverFields, checked: z.boolean() };
const waitForFields = {
  target: browserTargetSchema.optional(),
  text: requiredString(2_000).optional(),
  url: requiredString(INPUT_LIMITS.browserUrl).optional(),
  state: z.enum(["load", "domcontentloaded", "dom-quiet"]).optional(),
  timeoutMs: timeout,
};
const evaluateFields = {
  expression: z
    .string()
    .min(1)
    .max(64_000)
    .refine((value) => value.trim().length > 0, {
      message: "expression must not be blank",
    }),
  awaitPromise: z.boolean().optional(),
  timeoutMs: timeout,
};

export const BROWSER_SCRIPT_MAX_STEPS = 200;
export const BROWSER_SCRIPT_MAX_SLEEP_MS = 25_000;
const BROWSER_SCRIPT_MAX_CHARS = 20_000;
export const BROWSER_SCRIPT_DEFAULT_TIMEOUT_MS = 60_000;
export const BROWSER_SCRIPT_EVALUATE_MAX_BYTES = 1024 * 1024;
const BROWSER_SCRIPT_MAX_TIMEOUT_MS = 120_000;

const browserStepSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("navigate"), ...navigateFields }),
  z.strictObject({ action: z.literal("click"), ...clickFields }),
  z.strictObject({ action: z.literal("type"), ...typeFields }),
  z.strictObject({ action: z.literal("press"), ...pressFields }),
  z.strictObject({ action: z.literal("hover"), ...hoverFields }),
  z.strictObject({ action: z.literal("scroll"), ...scrollFields }),
  z.strictObject({ action: z.literal("select_option"), ...selectOptionFields }),
  z.strictObject({ action: z.literal("fill_date"), ...fillDateFields }),
  z.strictObject({ action: z.literal("set_checked"), ...setCheckedFields }),
  z.strictObject({ action: z.literal("wait_for"), ...waitForFields }),
  z.strictObject({ action: z.literal("evaluate"), ...evaluateFields }),
  z.strictObject({ action: z.literal("snapshot") }),
  z.strictObject({ action: z.literal("sleep"), ms: z.number().int().min(0).max(BROWSER_SCRIPT_MAX_SLEEP_MS) }),
]);

export type BrowserStep = z.infer<typeof browserStepSchema>;

export function parseBrowserStep(value: unknown): BrowserStep {
  const result = browserStepSchema.safeParse(isDynamicRecord(value) ? repairBrowserStep(value) : value);
  if (!result.success) throw new Error(`Invalid browser step: ${z.prettifyError(result.error)}`);
  return result.data;
}

export const BROWSER_TOOL_DEFINITIONS = [
  browserTool({
    name: "open",
    description: "Open an HTTP(S) URL in a new tab; returns its first snapshot.",
    shape: {
      url: requiredString(INPUT_LIMITS.browserUrl),
      browser: z.literal("chrome").optional(),
      keep: z.boolean().optional(),
    },
  }),
  browserTool({
    name: "list_tabs",
    description: "List open browser tabs, popup openerTabId, and blocked popups.",
    shape: {},
  }),
  browserTool({
    name: "status",
    description: "Get tabs, active control state, environments, recordings, and diagnostic error counts.",
    shape: {},
  }),
  browserTool({
    name: "snapshot",
    description:
      "Read semantic page content and element refs (viewport-first; truncated true if clipped). Repeat reads return a diff (added/changed/removed/textChanges); pass full: true for a full snapshot.",
    shape: { tabId, image, full: z.boolean().optional() },
  }),
  browserTool({
    name: "submit_secret",
    description: `Fill a saved password/authenticator code via loginId from list_logins, or request secure user input (otp for email/SMS). Select method and read a fresh snapshot first; never pass secrets. Use takeover for unclear method/length, recovery/symbol codes, ${passkeysRefused ? "or " : "passkeys or "}bank approval. Cards: fill_card.`,
    shape: {
      tabId,
      method: z.enum(["password", "otp", "authenticator"]),
      targets: z.array(browserTargetSchema).min(1).max(12),
      digits: z.number().int().min(0).max(12).default(6),
      submission: z.enum(["click", "enter", "on_input"]),
      submitTarget: browserTargetSchema.optional(),
      loginId: z.string().min(1).max(INPUT_LIMITS.vaultLoginId).optional(),
      username: z.string().max(VAULT_TEXT_LIMIT).optional(),
    },
    advertisedSchema: z.strictObject({
      tabId,
      method: z.enum(["password", "otp", "authenticator"]).describe("password, otp (email/SMS), or authenticator."),
      targets: z.array(compactBrowserTargetSchema).describe("Active step password/code field(s); no username."),
      digits: z.number().int().default(6).describe("Code length 4-12 (omit with loginId + 1 field, or for password)."),
      submission: z
        .enum(["click", "enter", "on_input"])
        .describe("click+submitTarget if any submit button exists; on_input only if auto-submits."),
      submitTarget: sameTargetSchema("Submit button target (same shape as targets[0]).").optional(),
      loginId: z.string().optional().describe("Saved login id from list_logins."),
      username: z.string().optional().describe("Typed username/email for password without loginId."),
    }),
  }),
  browserTool({
    name: "list_logins",
    description: `List saved logins (${PASSWORD_MANAGER_BRAND_NAMES.join(", ")}, OpenBot Vault) for this tab (pass id as loginId).`,
    shape: { tabId },
  }),
  browserTool({
    name: "list_vault_items",
    description:
      "List OpenBot Vault logins (id, website, username, hasTwoStepKey), cards (id, label, brand, last4, expiry, hasSecurityCode, limitUsd; use fill_card), and contacts (full fields). Never returns secrets.",
    shape: {},
  }),
  browserTool({
    name: "save_vault_item",
    description:
      "Add or update a contact, login, or card in OpenBot Vault (id from list_vault_items, not list_logins; omit id to add contact/login). Omitted fields keep values; never repeat secrets. Password/twoStepKey require a person chat turn.",
    shape: {
      kind: z.enum(["contact", "login", "card"]),
      id: identifier.optional().describe("Item id to update; omit to add."),
      label: vaultText.describe("Contact/card name."),
      ...vaultContactShape,
      website: vaultText,
      username: vaultText,
      password: z.string().max(VAULT_PASSWORD_LIMIT).optional(),
      twoStepKey: z.string().max(TWO_STEP_KEY_LIMIT).optional().describe("2FA key or otpauth://; empty clears."),
      nameOnCard: vaultText,
      expMonth: z.number().int().min(1).max(12).optional(),
      expYear: z.number().int().min(2000).max(2099).optional().describe("4 digits."),
      billingContactId: identifier.nullable().optional().describe("Billing contact id or null."),
    },
    advertisedSchema: z
      .object({
        kind: z.enum(["contact", "login", "card"]),
        id: z.string().optional().describe("Update id; omit to add."),
        expMonth: z.number().int().optional(),
        expYear: z.number().int().optional(),
      })
      .catchall(z.unknown())
      .describe(
        "Fields: contact(label,fullName,address,address2,city,region,postalCode,country ISO-2,phone,email), login(website,username,password,twoStepKey), card(label,nameOnCard,expMonth,expYear 4-digit,billingContactId|null).",
      ),
  }),
  browserTool({
    name: "request_vault_item",
    description:
      'Request a missing login, card, or contact via a Vault card and wait (owner/admin only; not external chats). Result: {"status":"saved","id","kind","name"}, {"status":"skipped","next"}, or {"status":"expired"}. Do not reopen after Skip.',
    shape: {
      kind: z.enum(UI_VAULT_REQUEST_KINDS),
      title: requiredString(UI_BLOCK_LIMITS.title).describe("Purpose in user's language."),
      label: vaultText.describe("Contact/card name."),
      ...vaultContactShape,
      website: vaultText,
      username: vaultText,
      nameOnCard: vaultText,
      expMonth: z.number().int().min(1).max(12).optional(),
      expYear: z.number().int().min(2000).max(2099).optional().describe("4 digits."),
    },
    advertisedSchema: z
      .object({
        kind: z.enum(UI_VAULT_REQUEST_KINDS),
        title: z.string().describe("Purpose in user's language."),
        expMonth: z.number().int().optional(),
        expYear: z.number().int().optional(),
      })
      .catchall(z.unknown())
      .describe(
        "Optional prefills: contact(label,fullName,address,address2,city,region,postalCode,country ISO-2,phone,email), login(website,username), card(label,nameOnCard,expMonth,expYear 4-digit).",
      ),
  }),
  browserTool({
    name: "delete_vault_item",
    description:
      "Delete a Vault item by id from list_vault_items (irreversible; ask first unless you added it or user requested).",
    shape: { id: identifier },
  }),
  browserTool({
    name: "fill_card",
    description:
      "Fill a saved Vault card into HTTPS page/payment-frame fields from a fresh snapshot (does not submit). Call when final total shows; owner approves unless within limits. Disables capture/evaluate/recording until navigation.",
    shape: {
      tabId,
      cardId: identifier,
      targets: z
        .strictObject({
          number: browserTargetSchema,
          securityCode: browserTargetSchema.optional(),
          expiry: browserTargetSchema.optional().describe("One field for month and year, such as MM/YY."),
          expMonth: browserTargetSchema.optional(),
          expYear: browserTargetSchema.optional(),
          nameOnCard: browserTargetSchema.optional(),
        })
        .refine((targets) => !(targets.expiry && (targets.expMonth || targets.expYear)), {
          message: "Use expiry, or expMonth and expYear, not both.",
        }),
      payment: z
        .strictObject({
          amountUsd: z
            .number()
            .min(0.01)
            .max(VAULT_CARD_LIMIT_MAX_CENTS / 100)
            .describe("Final total with tax, shipping and fees. Convert another currency and round up."),
          item: requiredString(VAULT_CARD_PAYMENT_ITEM_LIMIT).describe("What the user buys, in the user's language."),
        })
        .optional()
        .describe(
          "Never split or lower it. To correct a field on the same page, send it again: it counts once. Omit only when the page shows no total.",
        ),
      timeoutMs: timeout,
    },
    advertisedSchema: z.strictObject({
      tabId,
      cardId: identifier,
      targets: z
        .strictObject({
          number: compactBrowserTargetSchema,
          securityCode: sameTargetSchema("Same target shape as number.").optional(),
          expiry: sameTargetSchema("Same target shape as number.").optional(),
          expMonth: sameTargetSchema("Same target shape as number.").optional(),
          expYear: sameTargetSchema("Same target shape as number.").optional(),
          nameOnCard: sameTargetSchema("Same target shape as number.").optional(),
        })
        .describe("Card targets (same shape as number; use expiry or expMonth+expYear)."),
      payment: z
        .strictObject({
          amountUsd: z
            .number()
            .describe("Final total incl. tax, shipping, fees; convert other currencies and round up."),
          item: z.string().describe("What the user buys, in the user's language."),
        })
        .optional()
        .describe(
          "Never split or lower amount; a corrected refill on the same page counts once. Omit only if no total shown.",
        ),
      timeoutMs: timeout,
    }),
  }),
  browserTool({
    name: "request_link_payment",
    description:
      "Pay via user's Link account (link.com); waits <=5 min for approval and returns one-time cardId for fill_card. Call once with final total.",
    shape: {
      amount: z.number().int().positive().max(100_000_000).describe("Smallest currency unit, e.g. cents."),
      currency: z
        .string()
        .regex(/^[A-Za-z]{3}$/)
        .optional()
        .describe("ISO 4217."),
      merchantName: requiredString(200),
      merchantUrl: requiredString(2048).refine((value) => URL.canParse(value) && new URL(value).protocol === "https:", {
        message: "Use the https address of the merchant's site.",
      }),
      context: z.string().trim().min(100).max(2000).describe("Item, quantity, and reason for user."),
    },
  }),
  browserTool({
    name: "request_near_payment",
    description:
      "Pay via user's NEAR Intents wallet (owner approves unless allowed by rule). Call once per payment; never retry status uncertain.",
    shape: {
      domain: z
        .string()
        .refine(isNearRuleDomain, { message: "Use the lowercase host name of the site, such as api.example.com." })
        .describe("Site host name."),
      recipient: z
        .string()
        .refine(isNearRecipient, { message: "Use a NEAR account id, or chain:address." })
        .describe("NEAR account or chain:address."),
      asset: requiredString(NEAR_WALLET_LIMITS.asset).describe("Token symbol or asset id."),
      amount: z
        .string()
        .max(NEAR_WALLET_LIMITS.amount)
        .regex(/^(0|[1-9]\d*)(\.\d+)?$/u)
        .describe("Decimal token amount."),
      reason: z.string().trim().min(10).max(NEAR_WALLET_LIMITS.reason).describe("What payment buys."),
    },
  }),
  browserTool({
    name: "request_takeover",
    description: `Ask user to take over (use list_logins/submit_secret first) for unclear OAuth, CAPTCHA, ${passkeysRefused ? "" : "passkeys, "}unsupported payment, or no secure handoff.${passkeysRefused ? " Passkeys fail here; use another method." : ""}`,
    shape: {
      tabId,
      reason: z
        .enum(BROWSER_TAKEOVER_REASONS)
        .optional()
        .describe("sign-in-blocked if site refused sign-in from this IP."),
    },
  }),
  browserTool({
    name: "navigate",
    description: "Navigate a tab to an HTTP(S) URL, back/forward, or reload; returns a fresh snapshot.",
    shape: { tabId, ...navigateFields },
  }),
  browserTool({
    name: "click",
    description: `Click a target (ref, role, text, css, or point). ${ACTION_RESULT}`,
    shape: { tabId, ...clickFields, snapshot: actionSnapshot },
    advertisedSchema: z.strictObject({
      tabId,
      target: compactBrowserTargetSchema,
      timeoutMs: timeout,
      button: clickFields.button,
      clickCount: clickFields.clickCount,
      modifiers,
      snapshot: actionSnapshot,
    }),
  }),
  browserTool({
    name: "type",
    description: `Type into a target (or current focus if omitted). ${ACTION_RESULT} Mode requires a target.`,
    shape: { tabId, ...typeFields, snapshot: actionSnapshot },
    advertisedSchema: z.strictObject({
      tabId,
      target: compactTargetSummarySchema.optional(),
      timeoutMs: timeout,
      text: typeFields.text,
      mode: typeFields.mode,
      submit: typeFields.submit,
      snapshot: actionSnapshot,
    }),
  }),
  fillFieldsTool,
  browserTool({
    name: "press",
    description: `Press a key or shortcut such as Enter, Control+A, or Meta+Shift+P. ${ACTION_RESULT}`,
    shape: { tabId, ...pressFields, snapshot: actionSnapshot },
    advertisedSchema: z.strictObject({
      tabId,
      key: pressFields.key,
      target: compactTargetSummarySchema.optional(),
      timeoutMs: timeout,
      snapshot: actionSnapshot,
    }),
  }),
  browserTool({
    name: "hover",
    description: `Hover a unique target with trusted CDP pointer input. ${ACTION_RESULT}`,
    shape: { tabId, ...hoverFields, snapshot: actionSnapshot },
    advertisedSchema: z.strictObject({
      tabId,
      target: compactTargetSummarySchema,
      timeoutMs: timeout,
      snapshot: actionSnapshot,
    }),
  }),
  browserTool({
    name: "scroll",
    description: `Scroll the page or a target container by X/Y pixels. ${ACTION_RESULT}`,
    shape: { tabId, ...scrollFields, snapshot: actionSnapshot },
    advertisedSchema: z.strictObject({
      tabId,
      target: compactTargetSummarySchema.optional(),
      deltaX: scrollFields.deltaX,
      deltaY: scrollFields.deltaY,
      timeoutMs: timeout,
      snapshot: actionSnapshot,
    }),
  }),
  browserTool({
    name: "select_option",
    description: `Select options on native or ARIA selects by value or label. ${ACTION_RESULT}`,
    shape: { tabId, ...selectOptionFields, snapshot: actionSnapshot },
    advertisedSchema: z.strictObject({
      tabId,
      target: compactTargetSummarySchema,
      timeoutMs: timeout,
      values: selectOptionFields.values,
      snapshot: actionSnapshot,
    }),
  }),
  browserTool({
    name: "set_checked",
    description: `Set a checkbox or radio target to the requested checked state. ${ACTION_RESULT}`,
    shape: { tabId, ...setCheckedFields, snapshot: actionSnapshot },
    advertisedSchema: z.strictObject({
      tabId,
      target: compactTargetSummarySchema,
      timeoutMs: timeout,
      checked: setCheckedFields.checked,
      snapshot: actionSnapshot,
    }),
  }),
  browserTool({
    name: "drag",
    description: `Drag from source target to destination target. ${ACTION_RESULT}`,
    shape: {
      tabId,
      source: browserTargetSchema,
      target: browserTargetSchema,
      timeoutMs: timeout,
      snapshot: actionSnapshot,
    },
    advertisedSchema: z.strictObject({
      tabId,
      source: compactBrowserTargetSchema,
      target: sameTargetSchema("Same target shape as source."),
      timeoutMs: timeout,
      snapshot: actionSnapshot,
    }),
  }),
  browserTool({
    name: "upload_files",
    description: `Set local files on a file input or the file chooser a clicked target opens. ${ACTION_RESULT}`,
    shape: {
      ...targetAction,
      paths: z.array(z.string().min(1).max(INPUT_LIMITS.path)).min(1).max(INPUT_LIMITS.attachments),
    },
    advertisedSchema: z.strictObject({
      tabId,
      target: compactTargetSummarySchema,
      timeoutMs: timeout,
      snapshot: actionSnapshot,
      paths: z.array(z.string()),
    }),
  }),
  browserTool({
    name: "wait_for",
    description:
      "Wait for a URL, text, semantic target, load state, or DOM quiet condition, then return a fresh snapshot.",
    shape: { tabId, ...waitForFields },
    advertisedSchema: z.strictObject({
      tabId,
      target: compactTargetSummarySchema.optional(),
      text: waitForFields.text,
      url: waitForFields.url,
      state: waitForFields.state,
      timeoutMs: timeout,
    }),
  }),
  browserTool({
    name: "evaluate",
    description: "Evaluate JS in the main frame's page context; prefer snapshots/actions. Returns JSON up to 64 KB.",
    shape: { tabId, ...evaluateFields },
  }),
  browserTool({
    name: "set_environment",
    description:
      "Set the viewport, color scheme, and reduced motion; the user agent stays. reducedMotion false or system follows the OS.",
    shape: {
      tabId,
      preset: z.enum(["fill", "desktop", "tablet", "mobile", "custom"]).optional(),
      width: z.number().int().min(320).max(INPUT_LIMITS.browserDimension).optional(),
      height: z.number().int().min(240).max(INPUT_LIMITS.browserDimension).optional(),
      deviceScaleFactor: z.number().min(0.5).max(4).optional(),
      colorScheme: z.enum(["light", "dark", "system"]).optional(),
      reducedMotion: z.union([z.boolean(), z.enum(["reduce", "no-preference", "system"])]).optional(),
    },
  }),
  browserTool({
    name: "recording_start",
    description: "Start a silent WebM recording of a tab. It ends at 5 minutes, 100 MB, submit_secret or fill_card.",
    shape: { tabId },
  }),
  browserTool({
    name: "recording_stop",
    description: "Stop a tab recording, or get one that ended. Returns the Downloads path and metadata.",
    shape: { tabId },
  }),
  browserTool({
    name: "act",
    description:
      "Legacy compatibility tool. Prefer the specialized tools. Click, type, press, scroll, navigate history, or reload.",
    shape: {
      tabId,
      revision,
      action: legacyActionSchema,
    },
  }),
  browserTool({
    name: "screenshot",
    description:
      "Capture the visible page as an image; with a ref, only that element, which costs less context. save: true also writes a PNG to your workspace and returns its path.",
    shape: { tabId, ref: identifier.optional(), save: z.boolean().optional() },
  }),
  browserTool({
    name: "run_script",
    description:
      "Run sandboxed JS on one tab (<=200 steps, 60s default; no net/fs) + final snapshot. Await: navigate(url), click(t,opts?), type(t,text,opts?), press(key,t?), hover(t), scroll(dy,t?), selectOption(t,vals), fillDate(t,isoDate,format?,opts?), setChecked(t,bool), waitFor(text|cond|fn), sleep(ms), evaluate(expr|fn), snapshot(), declareCommits(names,settings?), enteringCommit(name), notCommitted(name), confirmCommit(kind?), saveAndReadBack({save,read,wanted,freeText?}), step({action,...fields}). Targets: CSS, role(r,n?), text(s), or object (.nth(i)). On possibleCommit, read back before retry. log(...); return JSON.",
    shape: {
      tabId,
      script: requiredString(BROWSER_SCRIPT_MAX_CHARS).describe(
        "Sandbox JS source (helpers exist only inside this code).",
      ),
      finalSnapshot: z.boolean().optional(),
      timeoutMs: z.number().int().min(1_000).max(BROWSER_SCRIPT_MAX_TIMEOUT_MS).optional(),
    },
  }),
  browserTool({
    name: "handle_dialog",
    description:
      "Answer the dialog that your action opened. accept: true is OK, false is Cancel. Returns the next dialog or the page status.",
    shape: { tabId, dialogId: identifier, accept: z.boolean() },
  }),
  browserTool({
    name: "close_tab",
    description: "Close a browser tab.",
    shape: { tabId },
  }),
] as const;

export const BROWSER_DYNAMIC_TOOLS = [
  {
    type: "namespace" as const,
    name: OPENBOT_BROWSER_NAMESPACE,
    description: "Operate OpenBot's private, persistent native Electron/CDP browser.",
    tools: BROWSER_TOOL_DEFINITIONS.filter((definition) => definition.name !== "act").map((definition) => ({
      type: "function" as const,
      name: definition.name,
      description: definition.description,
      inputSchema: advertisedJsonSchema(
        "advertisedSchema" in definition && definition.advertisedSchema
          ? definition.advertisedSchema
          : definition.schema,
      ),
    })),
  },
];

export type BrowserToolCall = ReturnType<(typeof BROWSER_TOOL_DEFINITIONS)[number]["parse"]>;
export type BrowserToolArguments<Name extends BrowserToolCall["tool"]> = Extract<
  BrowserToolCall,
  { tool: Name }
>["args"];

export function parseBrowserToolCall<Name extends BrowserToolCall["tool"]>(
  tool: Name,
  value: unknown,
): Extract<BrowserToolCall, { tool: Name }>;
export function parseBrowserToolCall(tool: string, value: unknown): BrowserToolCall;
export function parseBrowserToolCall(tool: string, value: unknown): BrowserToolCall {
  const definition = BROWSER_TOOL_DEFINITIONS.find((candidate) => candidate.name === tool);
  if (!definition) throw new Error(`Unknown browser tool: ${tool}`);
  return definition.parse(repairBrowserToolInput(tool, value).value);
}

export function parseBrowserToolArguments(tool: "upload_files", value: unknown): BrowserToolArguments<"upload_files">;
export function parseBrowserToolArguments(tool: string, value: unknown): BrowserToolCall["args"];
export function parseBrowserToolArguments(tool: string, value: unknown): BrowserToolCall["args"] {
  return parseBrowserToolCall(tool, value).args;
}
