import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/dialog";

export const messages = {
  "dialog.chooseAgentFolder": "Vyberte složku pro agenta {agent}",
  "dialog.chooseChannelFolder": "Vyberte složku pro kanál {channel}",
  "dialog.chooseAgentExclusion": "Vyberte složku, kterou {agent} nesmí měnit",
  "dialog.filter.images": "Obrázky",
  "dialog.filter.supportedFiles": "Podporované soubory",
  "dialog.filter.attachment": "Příloha",
  "dialog.filter.zipArchive": "ZIP archiv",
  "dialog.filter.jsonDocument": "Dokument JSON",
  "dialog.chooseAgentExport": "Vyberte export agenta",
  "dialog.chooseHermesFolder": "Vyberte složku Hermes",
  "dialog.filter.agentExports": "Exporty agentů",
  "dialog.chooseVaultCsv": "Vyberte export hesel",
  "dialog.filter.csv": "Soubory CSV",
  "dialog.saveExportSkill": "Uložit exportní dovednost",
  "dialog.saveTransfer": "Uložit soubor přenosu",
  "dialog.chooseTransfer": "Vyberte soubor přenosu",
  "dialog.filter.transfer": "Soubory přenosu OpenBot",
  "dialog.saveWorkflow": "Uložit soubor workflow",
  "dialog.filter.workflow": "Soubory workflow OpenBot",
  "dialog.chooseExternalLinkApp": "Vyberte prohlížeč",
  "dialog.filter.applications": "Aplikace",
} as const satisfies PartialTranslation<typeof source>;
