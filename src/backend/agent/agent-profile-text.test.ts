import { redactText, registerSecretValue } from "@openbot/logging";
import { describe, expect, it } from "vitest";
import { maskSavedOverProfile, readAgentText } from "./agent-profile-text";

const SAVED_SECRET = "Zq9vault77x";
const KEY = "sk-ant-api03-abcdefghijkl";

function readProfile(description: string, title = "Design") {
  return JSON.parse(readAgentText({ id: "agent-1", title, description }));
}

describe("agent profile that read_agent returns", () => {
  registerSecretValue(SAVED_SECRET);

  it.each(["- tokens.md: color, type, spacing", "ECONOMIA DE TOKENS:\n- Scripts first", "Write to nora@example.com"])(
    "keeps the words of %j",
    (text) => {
      expect(readProfile(text, text)).toEqual({ id: "agent-1", title: text, description: text });
    },
  );

  it("masks a saved secret and a known key format, also after a line break", () => {
    const text = `Login:\n${SAVED_SECRET}\n${KEY} end`;
    const masked = "Login:\n[redacted]\n[redacted] end";
    expect(readProfile(text, text)).toEqual({ id: "agent-1", title: masked, description: masked });
  });

  it("keeps the full mask on the other fields", () => {
    const payload = { id: "agent-1", title: "", description: "", skillsError: "token: hunter2 nora@example.com" };
    expect(JSON.parse(readAgentText(payload)).skillsError).toBe("token: [redacted] [redacted-email]");
  });

  it("keeps the full mask on log text", () => {
    expect(redactText(`tokens.md: color ${SAVED_SECRET} ${KEY}`)).toBe("tokens.md: [redacted] [redacted] [redacted]");
  });
});

describe("mask that an agent saves back", () => {
  const saved = { title: "Design", description: `Login ${SAVED_SECRET}. Be brief.` };

  it("names the field where the mask would replace a secret", () => {
    const { description } = readProfile(saved.description);
    expect(maskSavedOverProfile(saved, { description: `${description} Use lists.` })).toBe("description");
    expect(maskSavedOverProfile({ title: KEY, description: "" }, { title: "[redacted] lead" })).toBe("title");
  });

  it("refuses the mask of a secret when the agent also repairs an older mask", () => {
    const damaged = { title: "", description: `tokens.md: [redacted]\nKey ${KEY}` };
    expect(maskSavedOverProfile(damaged, { description: "tokens.md: color\nKey [redacted]" })).toBe("description");
    expect(maskSavedOverProfile(damaged, { description: `tokens.md: color\nKey ${KEY}` })).toBeNull();
  });

  it("refuses the mask of a secret when the agent also adds another secret", () => {
    const next = { description: `Login [redacted]. Be brief.\nBackup ${KEY}` };
    expect(maskSavedOverProfile(saved, next)).toBe("description");
  });

  it("lets an agent write the real value, remove it or change another field", () => {
    expect(maskSavedOverProfile(saved, { description: `Login ${SAVED_SECRET}. Use lists.` })).toBeNull();
    expect(maskSavedOverProfile(saved, { description: "Be brief." })).toBeNull();
    expect(maskSavedOverProfile(saved, { title: "Lead" })).toBeNull();
  });

  it("lets a user ask for the word [redacted] in a description with no secret", () => {
    const plain = { title: "Privacy", description: "Clean the notes." };
    expect(maskSavedOverProfile(plain, { description: "Replace names with [redacted]." })).toBeNull();
  });
});
