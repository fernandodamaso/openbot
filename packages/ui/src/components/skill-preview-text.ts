import type { MarketplaceSkillDetail } from "@openbot/contracts/ipc";
import type { AppTranslate } from "@openbot/i18n";
import { currentText } from "../text";

export function skillExamplePrompt(
  skill: Pick<MarketplaceSkillDetail, "examplePrompt">,
  t: AppTranslate = currentText().t,
): string {
  return skill.examplePrompt?.trim() || t("skill.preview.examplePrompt");
}

export function skillInstructions(
  skill: Pick<MarketplaceSkillDetail, "name" | "description" | "instructions">,
): string {
  const instructions = skill.instructions || skill.description;
  const [first, ...rest] = instructions.split(/\r?\n/u);
  return first?.replace(/^#\s+/u, "").trim() === skill.name ? rest.join("\n").trim() : instructions;
}
