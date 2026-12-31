import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/plugin";

export const messages = {
  "plugin.link.website": "Veb-sayt",
  "plugin.link.privacyPolicy": "Maxfiylik siyosati",
  "plugin.link.terms": "Foydalanish shartlari",
  "plugin.copyLink": "Havolani nusxalash",
  "plugin.askPrompt": "{name} dan soʻrang: {prompt}",
  "plugin.section.skills": "Koʻnikmalar",
  "plugin.section.information": "Maʼlumot",
  "plugin.info.developer": "Ishlab chiquvchi",
  "plugin.info.category": "Turkum",
  "plugin.info.version": "Versiya",

  "plugin.uninstallDialog.title": "{name} uzilsinmi?",
  "plugin.uninstallDialog.description":
    "Bu {name} ushbu kompyuterga oʻrnatgan narsalarni oʻchiradi. Ushbu xostdagi yoki ushbu agentdagi boshqa hech narsa oʻzgarmaydi.",
  "plugin.uninstallDialog.confirm": "Uzish",
  "plugin.uninstallDialog.appsLabel": "Oʻchiriladigan ilovalar, {number}",
  "plugin.uninstallDialog.appsTitle": "Ushbu xostdan oʻchiriladigan ilovalar",
  "plugin.uninstallDialog.appsNote":
    "Ularning vositalari endi mavjud boʻlmaydi va OpenBot ular uchun saqlagan har qanday kirish maʼlumoti unutiladi.",
  "plugin.uninstallDialog.skillsLabel": "Oʻchiriladigan koʻnikmalar, {number}",
  "plugin.uninstallDialog.skillsTitle": "{agentName} agentidan oʻchiriladigan koʻnikmalar",
} as const satisfies PartialTranslation<typeof source>;
