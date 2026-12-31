import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/skill";

export const messages = {
  "skill.title": "Koʻnikmalar",
  "skill.close": "Koʻnikmalarni yopish",
  "skill.detailsDescription": "{name} tafsilotlari",
  "skill.assignedDescription": "{name} uchun tayinlangan koʻnikmalar",
  "skill.addFromMarketplace": "Marketplaceʼdan qoʻshish",
  "skill.showLocal": "Mahalliy koʻnikmalarni koʻrsatish",
  "skill.limitReached":
    "Ushbu agent {limit} ta koʻnikma chekloviga yetdi. Boshqasini qoʻshishdan oldin bitta koʻnikmani oʻchiring.",
  "skill.managedOnHost": "Ushbu agentning koʻnikmalari xostda boshqariladi.",
  "skill.loading": "Koʻnikmalar yuklanmoqda…",
  "skill.loadingDetails": "Tafsilotlar yuklanmoqda…",
  "skill.emptyEnabled": "Ushbu agentda yoqilgan koʻnikmalar yoʻq.",
  "skill.emptyAssigned": "Ushbu agentga hali koʻnikmalar tayinlanmagan.",
  "skill.folderSkill": "OpenBot ushbu koʻnikmani oʻrnatmagan. Uni {location} ichida tahrirlang yoki oʻchiring.",
  "skill.moreFor": "{name} uchun yana",
  "skill.update": "Yangilash",
  "skill.updateName": "{name} ni yangilash",
  "skill.enableName": "{name} ni yoqish",
  "skill.repair": "Tuzatish",
  "skill.uninstall": "Oʻchirish",
  "skill.version": "v{version}",
  "skill.versionUpdate": "v{installed} · v{available} mavjud",

  "skill.loadFailed": "Koʻnikmalarni yuklab boʻlmadi.",
  "skill.loadDetailsFailed": "Koʻnikma tafsilotlarini yuklab boʻlmadi.",
  "skill.enableFailed": "Koʻnikmani yoqib boʻlmadi.",
  "skill.disableFailed": "Koʻnikmani oʻchirib boʻlmadi.",
  "skill.removeFailed": "Koʻnikmani oʻchirib boʻlmadi.",
  "skill.updateFailed": "Koʻnikmani yangilab boʻlmadi.",

  "skill.confirm.replaceTitle": "Mahalliy oʻzgarishlar almashtirilsinmi?",
  "skill.confirm.removeTitle": "Ushbu koʻnikma oʻchirilsinmi?",
  "skill.confirm.replaceBody":
    "Ushbu koʻnikmani yangilash mahalliy fayllarni eng soʻnggi koʻnikma paketi bilan almashtiradi. Ushbu koʻnikma jildidagi tahrirlaringiz yoʻqoladi.",
  "skill.confirm.removeModifiedBody":
    "Ushbu koʻnikmada agent ish maydonida mahalliy oʻzgarishlar bor. Oʻchirish ushbu fayllarni oʻchirib tashlaydi. Asl chat xabarlari saqlanib qoladi.",
  "skill.confirm.removeBody": "OpenBot ushbu koʻnikmani agentdan olib tashlaydi. Chat tarixi saqlanib qoladi.",
  "skill.confirm.replace": "Koʻnikmani almashtirish",
  "skill.confirm.remove": "Koʻnikmani oʻchirish",

  "skill.unavailable.readOnly": "Masofaviy koʻnikmalar faqat oʻqish uchun.",
  "skill.unavailable.add": "Sinab koʻrish uchun ushbu koʻnikmani qoʻshing.",
  "skill.unavailable.repair": "Sinab koʻrish uchun ushbu koʻnikmani tuzating.",
  "skill.unavailable.updateVersion": "Ushbu versiyani sinab koʻrish uchun koʻnikmani yangilang.",
  "skill.unavailable.updateRevision": "Ushbu tahrirni sinab koʻrish uchun koʻnikmani yangilang.",
  "skill.unavailable.saving": "Ushbu koʻnikma saqlanib boʻlishini kuting, soʻng sinab koʻring.",
  "skill.unavailable.composer": "Agent yozish maydoni mavjud emas.",

  "skill.toolbar.source": "Koʻnikma manbai",
  "skill.toolbar.all": "Barchasi",
  "skill.toolbar.local": "Mahalliy",
  "skill.toolbar.enabled": "Yoqilgan",
  "skill.toolbar.create": "Koʻnikma yaratish",

  "skill.local.loadFailed": "Mahalliy koʻnikmalarni yuklab boʻlmadi.",
  "skill.local.toggleFailed": "Koʻnikma holatini oʻzgartirib boʻlmadi.",
  "skill.local.addFailed": "Mahalliy koʻnikmani qoʻshib boʻlmadi.",
  "skill.local.back": "Mahalliy koʻnikmalarga qaytish",
  "skill.local.added": "Qoʻshildi",
  "skill.local.add": "Koʻnikma qoʻshish",
  "skill.local.loading": "Mahalliy koʻnikmalar yuklanmoqda…",
  "skill.local.empty": "Hali mahalliy koʻnikmalar yoʻq.",
  "skill.local.deleteDescription":
    "Bu koʻnikmani koʻnikmalar kutubxonasidan va unga ega har bir agentdan mahalliy oʻzgarishlari bilan birga oʻchirib tashlaydi. Agar ish jarayoni chatida boʻlsa, u ham yoʻqotadi. Buni bekor qilib boʻlmaydi.",
  "skill.local.deleteFailed": "Koʻnikmani oʻchirib boʻlmadi. Qayta urinib koʻring.",

  "skill.preview.label": "{name} oldindan koʻrish",
  "skill.preview.examplePrompt": "Ushbu koʻnikmadan foydalanishda yordam bering.",
  "skill.preview.try": "Koʻnikmani sinash",
  "skill.preview.linkFailed": "Havolani ochib boʻlmadi.",

  "skill.marketplace.changed": {
    one: "{name} {count} ta agentda oʻzgartirildi.",
    other: "{name} {count} ta agentda oʻzgartirildi.",
  },
  "skill.marketplace.updated": {
    one: "{name} {count} ta agentda yangilandi.",
    other: "{name} {count} ta agentda yangilandi.",
  },
  "skill.marketplace.undone": "{name} ga kiritilgan oʻzgarish bekor qilindi.",
  "skill.marketplace.confirmAgents": "Agentlar: {agents}.",
  "skill.marketplace.limitReason": "Bir agentda koʻpi bilan {limit} ta koʻnikma boʻlishi mumkin.",
  "skill.marketplace.cannotRemove": "OpenBot oʻrnatilgan yoki oʻzi oʻrnatmagan koʻnikmani olib tashlay olmaydi.",
} as const satisfies PartialTranslation<typeof source>;
