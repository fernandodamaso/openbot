import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/dialog";

export const messages = {
  "dialog.chooseAgentFolder": "{agent} uchun jild tanlang",
  "dialog.chooseChannelFolder": "{channel} uchun jild tanlang",
  "dialog.chooseAgentExclusion": "{agent} oʻzgartirmasligi kerak boʻlgan jildni tanlang",
  "dialog.filter.images": "Rasmlar",
  "dialog.filter.supportedFiles": "Qoʻllab-quvvatlanadigan fayllar",
  "dialog.filter.attachment": "Ilova",
  "dialog.filter.zipArchive": "ZIP arxivi",
  "dialog.filter.jsonDocument": "JSON hujjati",
  "dialog.chooseAgentExport": "Agent eksportini tanlang",
  "dialog.chooseHermesFolder": "Hermes jildini tanlang",
  "dialog.filter.agentExports": "Agent eksportlari",
  "dialog.chooseVaultCsv": "Parollar eksportini tanlang",
  "dialog.filter.csv": "CSV fayllari",
  "dialog.saveExportSkill": "Eksport koʻnikmasini saqlash",
  "dialog.saveTransfer": "Koʻchirish faylini saqlash",
  "dialog.chooseTransfer": "Koʻchirish faylini tanlang",
  "dialog.filter.transfer": "OpenBot koʻchirish fayllari",
  "dialog.saveWorkflow": "Ish jarayoni faylini saqlash",
  "dialog.filter.workflow": "OpenBot ish jarayoni fayllari",
  "dialog.chooseExternalLinkApp": "Brauzer tanlang",
  "dialog.filter.applications": "Ilovalar",
} as const satisfies PartialTranslation<typeof source>;
