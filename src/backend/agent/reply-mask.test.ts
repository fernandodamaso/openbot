import { replaceSecretValueGroup } from "@openbot/logging";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { modelTextMask } from "../mcp-redaction";
import { ReplyMask } from "./reply-mask";

const vaultPassword = "Sl0pe-Harbor-7731";
const shortPassword = "mint";
const appKey = "app-env-value-4410";
const cardNumber = "4111 1111 1111 1111";
const appPhrase = "blue river quiet stone";
const after = "and then many more words in the reply ";
const owner = { agentId: "agent-1", threadId: "thread-1", turnId: "turn-1" };

function stream(mask: ReplyMask, deltas: readonly string[]): { shown: string; steps: string[] } {
  let shown = "";
  const steps: string[] = [];
  for (const delta of deltas) {
    shown = mask.appendDelta(owner, "message-1", shown, delta).text;
    steps.push(shown);
  }
  return { shown, steps };
}

function chunks(text: string, size: number): string[] {
  const parts: string[] = [];
  for (let index = 0; index < text.length; index += size) parts.push(text.slice(index, index + size));
  return parts;
}

function pemKey(lines: number): string {
  const body = Array.from(
    { length: lines },
    (_, index) => `MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC${String(index).padStart(4, "0")}`,
  );
  return ["-----BEGIN PRIVATE KEY-----", ...body, "-----END PRIVATE KEY-----"].join("\n");
}

describe("ReplyMask", () => {
  beforeAll(() => {
    replaceSecretValueGroup("reply-mask-test", [{ values: [vaultPassword, shortPassword], allowShort: true }]);
  });

  afterAll(() => {
    replaceSecretValueGroup("reply-mask-test", []);
  });

  const mask = () => new ReplyMask(() => modelTextMask([appKey]));

  it("never shows a part of a Vault password that the provider streams in small parts", () => {
    const reply = `The ssh output shows the password ${vaultPassword} in the log.`;
    const { shown, steps } = stream(mask(), chunks(reply, 3));
    expect(steps.some((step) => step.includes(vaultPassword.slice(0, 4)))).toBe(false);
    expect(shown).toBe("The ssh output shows the password [redacted] in the ");
  });

  it("never shows the start or the end of a known key format", () => {
    const key = "sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789";
    const { shown, steps } = stream(mask(), chunks(`Key: ${key} done `, 4));
    expect(steps.some((step) => step.includes("sk-ant") || step.includes("0123456789"))).toBe(false);
    expect(shown).toBe("Key: [redacted] done ");
  });

  it("masks the value of an app of the agent", () => {
    expect(stream(mask(), chunks(`env has ${appKey} `, 5)).shown).toBe("env has ••• ");
  });

  it("keeps a normal word that contains a short Vault password", () => {
    const { shown, steps } = stream(mask(), chunks("The mint tea and peppermint are ready. ", 2));
    expect(shown).toBe("The [redacted] tea and peppermint are ready. ");
    expect(steps.some((step) => step.endsWith("mint"))).toBe(false);
  });

  it("masks a password at the end of a long reply when the reply is finished", () => {
    const filler = "word ".repeat(1000);
    const replies = mask();
    let shown = "";
    for (const delta of chunks(`${filler}password ${vaultPassword}`, 7))
      shown = replies.appendDelta(owner, "message-1", shown, delta).text;
    expect(shown).toBe(`${filler}password `);
    expect(replies.finish("message-1")?.text).toBe(`${filler}password [redacted]`);
  });

  it("masks a password that a long reply divides at the settled part", () => {
    const filler = "word ".repeat(300);
    const reply = `${filler}${vaultPassword} ${"tail ".repeat(400)}`;
    const { shown, steps } = stream(mask(), chunks(reply, 1));
    expect(steps.some((step) => step.includes(vaultPassword.slice(0, 4)))).toBe(false);
    expect(shown).toBe(`${filler}[redacted] ${"tail ".repeat(400)}`);
  });

  it("never shows a private key that is longer than the settled distance", () => {
    const key = pemKey(40);
    const { shown, steps } = stream(mask(), chunks(`Here is the key:\n${key}\nDone. `, 9));
    expect(key.length).toBeGreaterThan(2048);
    expect(steps.some((step) => step.includes("MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC"))).toBe(false);
    expect(shown).toBe("Here is the key:\n[redacted]\nDone. ");
  });

  it("gives the full masked text of each open message when the turn ends", () => {
    const replies = mask();
    replies.appendDelta(owner, "message-1", "", `thinking about ${vaultPassword}`);
    replies.appendDelta({ ...owner, turnId: "turn-2" }, "message-2", "", "other turn");
    expect(replies.finishTurn("turn-1")).toEqual([
      { ...owner, messageId: "message-1", text: "thinking about [redacted]" },
    ]);
    expect(replies.finish("message-1")).toBeUndefined();
    expect(replies.finish("message-2")?.text).toBe("other turn");
  });

  it("masks the full text when the provider completes the message", () => {
    expect(mask().complete("message-1", `done: ${vaultPassword}`)).toBe("done: [redacted]");
  });

  it("keeps a domain that holds an app value while the reply streams in small parts", () => {
    const replies = new ReplyMask(() => modelTextMask(["mystore"]));
    const { shown, steps } = stream(replies, chunks("Open https://mystore.sa or mystore now ", 2));
    expect(shown).toBe("Open https://mystore.sa or ••• now ");
    expect(steps.some((step) => step.includes("or mystore") || step.includes("•••.sa"))).toBe(false);
  });

  it("starts again from the provider text after an item update", () => {
    const replies = mask();
    replies.appendDelta(owner, "message-1", "", "old text that the update replaces ");
    const updated = replies.complete("message-1", "New text ");
    expect(replies.appendDelta(owner, "message-1", updated, `with ${vaultPassword} `).text).toBe(
      "New text with [redacted] ",
    );
  });

  it("reports exact incremental deltas across settled boundaries and falls back when shown changes", () => {
    const replies = mask();
    const reply = `${"word ".repeat(350)}key ${vaultPassword} ${"tail ".repeat(350)}`;
    let shown = "";
    let rebuilt = "";
    for (const part of chunks(reply, 5)) {
      const next = replies.appendDelta(owner, "message-delta", shown, part);
      expect(next.rewritten).toBe(!next.text.startsWith(shown));
      if (next.rewritten) rebuilt = next.text;
      else {
        expect(next.delta).toBe(next.text.slice(shown.length));
        rebuilt += next.delta;
      }
      shown = next.text;
    }
    expect(rebuilt).toBe(shown);
    expect(shown).toBe(`${"word ".repeat(350)}key [redacted] ${"tail ".repeat(350)}`);
    const diverged = replies.appendDelta(owner, "message-delta", "different prefix", " more ");
    expect(diverged.rewritten).toBe(true);
    expect(diverged.delta).toBe("");
  });

  it("masks a long secret after more than 8192 characters with no whitespace", () => {
    const longSecret = `secret_${"x".repeat(296)}`;
    replaceSecretValueGroup("reply-mask-long-nospace", [{ values: [longSecret] }]);
    try {
      const prefix = `${"文".repeat(7_899)}。`;
      const jwt = `eyJ${"a".repeat(200)}.eyJ${"b".repeat(200)}.${"c".repeat(80)}`;
      for (const secret of [longSecret, jwt]) {
        const replies = mask();
        const { steps } = stream(replies, chunks(`${prefix}${secret} end `, 13));
        expect(steps.some((step) => step.includes(secret.slice(0, 32)))).toBe(false);
        expect(replies.finish("message-1")?.text).toBe(`${prefix}[redacted] end `);
      }
    } finally {
      replaceSecretValueGroup("reply-mask-long-nospace", []);
    }
  });
});

describe("ReplyMask with saved values that have spaces", () => {
  beforeAll(() => {
    replaceSecretValueGroup("reply-mask-spaced-test", [{ values: [cardNumber] }]);
  });

  afterAll(() => {
    replaceSecretValueGroup("reply-mask-spaced-test", []);
  });

  const appValues = [appKey, appPhrase];
  const mask = () => new ReplyMask(() => modelTextMask(appValues));

  it("never shows the first groups of a saved card number", () => {
    const replies = mask();
    const { shown, steps } = stream(replies, chunks(`Card ${cardNumber} is saved, ${after}`, 2));
    expect(steps.some((step) => step.includes("4111"))).toBe(false);
    expect(shown.startsWith("Card [redacted] is saved, ")).toBe(true);
    expect(replies.finish("message-1")?.text).toBe(`Card [redacted] is saved, ${after}`);
  });

  it("never shows the first words of an app value with spaces", () => {
    const replies = mask();
    const { steps } = stream(replies, chunks(`Phrase ${appPhrase} ok ${after}`, 3));
    expect(steps.some((step) => step.includes("blue river"))).toBe(false);
    expect(replies.finish("message-1")?.text).toBe(`Phrase ••• ok ${after}`);
  });

  it("masks a card number that a long reply divides at the settled part", () => {
    const filler = "word ".repeat(300);
    const replies = mask();
    const { steps } = stream(replies, chunks(`${filler}${cardNumber} ${"tail ".repeat(400)}`, 1));
    expect(steps.some((step) => step.includes("4111"))).toBe(false);
    expect(replies.finish("message-1")?.text).toBe(`${filler}[redacted] ${"tail ".repeat(400)}`);
  });

  it("never shows a saved SSH key or one line of it", () => {
    const line = "QyNTUxOQAAACBq9xLm3Vt7Rk2Wc8Yh5Pz0aJfE1uNsTbG4dKoXyQmZ6wAAAJg8Fv1JPBb9";
    const sshKey = [
      "-----BEGIN OPENSSH PRIVATE KEY-----",
      "b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQAAAAAAAAABAAAAMwAAAAtzc2gtZW",
      line,
      "-----END OPENSSH PRIVATE KEY-----",
    ].join("\n");
    replaceSecretValueGroup("reply-mask-ssh-key", [{ values: [sshKey], allowShort: true }]);
    try {
      for (const reply of [`The file holds:\n${sshKey}\n${after}`, `Line two is\n${line}\n${after}`]) {
        const replies = mask();
        const { steps } = stream(replies, chunks(reply, 5));
        expect(steps.some((step) => step.includes(line.slice(0, 12)))).toBe(false);
        expect(replies.finish("message-1")?.text).not.toContain(line);
        expect(mask().complete("message-2", reply)).not.toContain(line);
      }
    } finally {
      replaceSecretValueGroup("reply-mask-ssh-key", []);
    }
  });

  it("never shows the short last line of a saved SSH key", () => {
    const line = "QyNTUxOQAAACBq9xLm3Vt7Rk2Wc8Yh5Pz0aJfE1uNsTbG4dKoXyQmZ6wAAAJg8Fv1JPBb9";
    const shortLine = "AAAAAXQBAgME";
    const tinyLine = "Bw==";
    const end = "-----END OPENSSH PRIVATE KEY-----";
    const sshKey = ["-----BEGIN OPENSSH PRIVATE KEY-----", line, shortLine, tinyLine, end].join("\n");
    replaceSecretValueGroup("reply-mask-ssh-tail", [{ values: [sshKey], allowShort: true }]);
    try {
      for (const reply of [`Tail:\n${shortLine}\n${tinyLine}\n${end}\n${after}`, `Line ${shortLine} ${after}`]) {
        const replies = mask();
        const { steps } = stream(replies, chunks(reply, 3));
        expect(steps.some((step) => step.includes(shortLine) || step.includes(`${tinyLine}\n`))).toBe(false);
        expect(replies.finish("message-1")?.text).not.toMatch(/AAAAAXQBAgME|Bw==/u);
      }
      expect(mask().complete("message-2", `The hash ends in ${tinyLine} here.`)).toBe(
        `The hash ends in ${tinyLine} here.`,
      );
    } finally {
      replaceSecretValueGroup("reply-mask-ssh-tail", []);
    }
  });
});

describe("ReplyMask with a saved number that has a label after it", () => {
  beforeAll(() => {
    replaceSecretValueGroup("reply-mask-number-test", [{ values: ["1299", "mint"], allowShort: true }]);
  });

  afterAll(() => {
    replaceSecretValueGroup("reply-mask-number-test", []);
  });

  it.each([
    "1299 is your passcode",
    "1299 mint mint mint passcode",
    "1299 est votre mot de passe",
    "1299 هي لك كلمة المرور",
  ])("never shows the number before the label arrives: %s", (text) => {
    for (const size of [1, 4, 9]) {
      const replies = new ReplyMask(() => modelTextMask([]));
      const { steps } = stream(replies, chunks(`Use ${text}, ${after}`, size));
      expect(steps.some((step) => step.includes("1299"))).toBe(false);
      expect(replies.finish("message-1")?.text).not.toContain("1299");
    }
  });

  it("shows a number without a label", () => {
    const replies = new ReplyMask(() => modelTextMask([]));
    const { shown } = stream(replies, chunks(`It costs $1299 today, ${after}${after}`, 4));
    expect(shown.startsWith("It costs $1299 today, ")).toBe(true);
  });
});

describe("ReplyMask long streaming and boundary regressions", () => {
  it("streams a long plain turn with secrets across settle boundaries with exact parity", () => {
    const secrets = [...Array.from({ length: 20 }, (_, index) => `long_turn_secret_${index}_9f8e7d6c`), "1299"];
    replaceSecretValueGroup("reply-mask-long-plain", [{ values: secrets, allowShort: true }]);
    try {
      const m = modelTextMask([appKey]);
      const replies = new ReplyMask(() => m);
      const paragraph = "The service processes status updates from https://docs.example.com/guide?page=1 cleanly. ";
      const reply = [
        paragraph.repeat(120),
        `Token ${secrets[0]} and Bearer abcdefgh12345678 `,
        paragraph.repeat(120),
        `Cookie: sid=topsecretvalue123; theme=dark\n`,
        `Authorization: Basic YWxhZGRpbjpvcGVuc2VzYW1l `,
        `PIN: 1299 and 1299 is your passcode `,
        paragraph.repeat(120),
        `App ${appKey} end `,
      ].join("");
      const { steps } = stream(replies, chunks(reply, 3));
      const finalText = replies.finish("message-1")?.text ?? "";
      expect(finalText).toBe(m.mask(reply));
      expect(steps.some((step) => step.includes(secrets[0] ?? "") || step.includes("topsecretvalue123"))).toBe(false);
      expect(steps.some((step) => step.includes("YWxhZGRpbjpvcGVuc2VzYW1l") || step.includes("1299"))).toBe(false);
    } finally {
      replaceSecretValueGroup("reply-mask-long-plain", []);
    }
  });

  it("handles unclosed fake and real PEM headers without losing later redaction parity", () => {
    const m = modelTextMask([appKey]);
    const prose = "ordinary words in a paragraph that keep streaming smoothly ";
    const fakePem = `Intro -----BEGIN FAKE HEADER in prose ${prose.repeat(400)}key ${appKey} done `;
    const fakeReplies = new ReplyMask(() => m);
    stream(fakeReplies, chunks(fakePem, 5));
    expect(fakeReplies.finish("message-1")?.text).toBe(m.mask(fakePem));

    const delayedClose = `Before -----BEGIN PRIVATE KEY----- prose ${prose.repeat(60)}-----END PRIVATE KEY----- after ${appKey} `;
    const delayedReplies = new ReplyMask(() => m);
    stream(delayedReplies, chunks(delayedClose, 7));
    expect(delayedReplies.finish("message-1")?.text).toBe(m.mask(delayedClose));

    const unclosedLong = `Start -----BEGIN PRIVATE KEY----- prose ${prose.repeat(450)}secret ${appKey} end `;
    const unclosedReplies = new ReplyMask(() => m);
    stream(unclosedReplies, chunks(unclosedLong, 11));
    expect(unclosedReplies.finish("message-1")?.text).toBe(m.mask(unclosedLong));

    const realKey = `${prose.repeat(5)}\n${pemKey(50)}\nAfter key ${appKey} done `;
    const realReplies = new ReplyMask(() => m);
    const { steps } = stream(realReplies, chunks(realKey, 5));
    expect(steps.some((step) => step.includes("MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC"))).toBe(false);
    expect(realReplies.finish("message-1")?.text).toBe(m.mask(realKey));
  });

  it("streams a long CJK no-whitespace run and masks embedded secrets", () => {
    const cjkSecret = `cjk_token_${"z".repeat(48)}`;
    replaceSecretValueGroup("reply-mask-cjk-long", [{ values: [cjkSecret] }]);
    try {
      const m = modelTextMask([appKey]);
      const replies = new ReplyMask(() => m);
      const block = "这是一个没有空格的中文长流式输出测试段落".repeat(450);
      const reply = `${block}。${cjkSecret}。${block}。${appKey} `;
      const { steps } = stream(replies, chunks(reply, 3));
      expect(steps.some((step) => step.includes(cjkSecret.slice(0, 16)))).toBe(false);
      expect(replies.finish("message-1")?.text).toBe(m.mask(reply));
    } finally {
      replaceSecretValueGroup("reply-mask-cjk-long", []);
    }
  });

  it("holds back and masks a multi-line secret longer than the default settle distance", () => {
    const bigMultiLine = Array.from(
      { length: 36 },
      (_, index) => `multi-line-secret-row-${String(index).padStart(2, "0")}-alpha-beta-gamma-delta-epsilon-zeta`,
    ).join("\n");
    expect(bigMultiLine.length).toBeGreaterThan(2_000);
    replaceSecretValueGroup("reply-mask-large-multiline", [{ values: [bigMultiLine], allowShort: true }]);
    try {
      const m = modelTextMask([appKey]);
      expect(m.holdBack).toBeGreaterThan(2_000);
      const replies = new ReplyMask(() => m);
      const filler = "ordinary prose words streaming steadily across the reply ";
      const reply = `${filler.repeat(40)}\n${bigMultiLine}\n${filler.repeat(80)}`;
      const { steps } = stream(replies, chunks(reply, 5));
      expect(steps.some((step) => step.includes("multi-line-secret-row-00"))).toBe(false);
      expect(steps.some((step) => step.includes("multi-line-secret-row-29"))).toBe(false);
      const finalText = replies.finish("message-1")?.text ?? "";
      expect(finalText).toBe(m.mask(reply));
      expect(finalText).not.toContain("multi-line-secret-row-00");
    } finally {
      replaceSecretValueGroup("reply-mask-large-multiline", []);
    }
  });

  it("never leaks short or medium spaced secrets across incremental or settle splits", () => {
    const shortSpaced = "alpha beta gamma delta epsilon";
    const mediumSpaced = Array.from({ length: 24 }, (_, index) => `word${String(index).padStart(2, "0")}tok`).join(" ");
    expect(mediumSpaced.length).toBeGreaterThan(150);
    expect(mediumSpaced.length).toBeLessThan(400);
    for (const secret of [shortSpaced, mediumSpaced]) {
      replaceSecretValueGroup("reply-mask-spaced-regression", [{ values: [secret], allowShort: true }]);
      try {
        const m = modelTextMask([appKey]);
        const replies = new ReplyMask(() => m);
        const reply = `${"word ".repeat(30)}${secret} ${"word ".repeat(300)}`;
        const { steps } = stream(replies, chunks(reply, 5));
        const finalText = replies.finish("message-1")?.text ?? "";
        expect(steps.some((step) => step.includes(secret.slice(0, 12)))).toBe(false);
        expect(finalText).toBe(m.mask(reply));
        expect(finalText).not.toContain(secret.slice(0, 12));
      } finally {
        replaceSecretValueGroup("reply-mask-spaced-regression", []);
      }
    }
  });

  it("never leaks a PEM private key with long whitespace or escaped newlines before its base64 body", () => {
    const m = modelTextMask([appKey]);
    const body = "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC000011112222";
    for (const gap of ["\n".repeat(160), "\\n".repeat(90)]) {
      const reply = `${"padding ".repeat(30)}-----BEGIN PRIVATE KEY-----${gap}${body}\n-----END PRIVATE KEY-----\nDone `;
      const replies = new ReplyMask(() => m);
      const { steps } = stream(replies, chunks(reply, 5));
      const finalText = replies.finish("message-1")?.text ?? "";
      expect(steps.some((step) => step.includes(body.slice(0, 16)))).toBe(false);
      expect(finalText).toBe(m.mask(reply));
      expect(finalText).not.toContain(body.slice(0, 16));
    }
  });

  it("never leaks multiline Cookie headers or Authorization headers with authorization scheme", () => {
    const m = modelTextMask([appKey]);
    for (const payload of [
      "Cookie:\nsid=topsecretvalue123",
      "Cookie\n: sid=topsecretvalue123",
      "Authorization: authorization secret12345678",
    ]) {
      const reply = `${"padding ".repeat(20)}${payload} ${"tail ".repeat(260)}`;
      const replies = new ReplyMask(() => m);
      const { steps } = stream(replies, chunks(reply, 5));
      const finalText = replies.finish("message-1")?.text ?? "";
      expect(steps.some((step) => step.includes("topsecretvalue123") || step.includes("secret12345678"))).toBe(false);
      expect(finalText).toBe(m.mask(reply));
      expect(finalText).not.toContain("topsecretvalue123");
      expect(finalText).not.toContain("secret12345678");
    }
  });

  it("never leaks labeled numbers across newlines, punctuation, or chained labels", () => {
    replaceSecretValueGroup("reply-mask-labeled-regression", [{ values: ["1299"], allowShort: true }]);
    try {
      const m = modelTextMask([appKey]);
      for (const payload of ["PIN:\n1299", "PIN: ... 1299", "PIN is 1299. Password is not here yet"]) {
        const reply = `${"padding ".repeat(20)}${payload} ${"tail ".repeat(260)}`;
        const replies = new ReplyMask(() => m);
        const { steps } = stream(replies, chunks(reply, 5));
        const finalText = replies.finish("message-1")?.text ?? "";
        expect(steps.some((step) => step.includes("1299"))).toBe(false);
        expect(finalText).toBe(m.mask(reply));
        expect(finalText).not.toContain("1299");
      }
    } finally {
      replaceSecretValueGroup("reply-mask-labeled-regression", []);
    }
  });

  it("keeps unsettled visible text intact when settle parity fails while a PEM key streams in the tail", () => {
    const straddlingSecret = "redacted secret phrase crossing settle boundary";
    replaceSecretValueGroup("reply-mask-settle-pem-parity", [{ values: [straddlingSecret], allowShort: true }]);
    try {
      const m = modelTextMask([appKey]);
      const replies = new ReplyMask(() => m);
      const lead = `Visible intro ${"word ".repeat(96)}`;
      const middle = "between ".repeat(115);
      const key = pemKey(8);
      const reply = `${lead}${straddlingSecret} ${middle}\n${key}\nAfter key `;
      const { steps } = stream(replies, chunks(reply, 5));
      const introVisibleAt = steps.findIndex((step) => step.startsWith("Visible intro "));
      expect(introVisibleAt).toBeGreaterThan(0);
      expect(steps.slice(introVisibleAt).every((step) => step.startsWith("Visible intro "))).toBe(true);
      expect(steps.some((step) => step.includes("MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC"))).toBe(false);
      expect(steps.some((step) => step.includes(straddlingSecret.slice(0, 15)))).toBe(false);
      expect(replies.finish("message-1")?.text).toBe(m.mask(reply));
    } finally {
      replaceSecretValueGroup("reply-mask-settle-pem-parity", []);
    }
  });
});
