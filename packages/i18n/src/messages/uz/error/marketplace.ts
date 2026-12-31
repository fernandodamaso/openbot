import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/marketplace";

export const messages = {
  "error.marketplace.timezoneInvalid": "Mahalliy vaqt mintaqasi yaroqsiz.",
  "error.marketplace.installedAgentMissing": "Oʻrnatilgan agent endi mavjud emas.",
  "error.marketplace.differentListing": "Ushbu mahalliy agent boshqa Marketplace agentidan oʻrnatilgan.",
  "error.marketplace.marketplaceAvatarInvalid": "Marketplace agentining avatari yaroqsiz.",
  "error.marketplace.shareCardInvalid": "Ulashish kartasi yaroqsiz.",
  "error.marketplace.cannotPublish": "Ushbu agentni nashr etib boʻlmaydi.",
  "error.marketplace.templateName": {
    one: "Bu agentga 1 dan {count} tagacha belgidan iborat nom bering.",
    other: "Bu agentga 1 dan {count} tagacha belgidan iborat nom bering.",
  },
  "error.marketplace.templateRole": {
    one: "Rol {count} belgidan uzun. Uni qisqartiring.",
    other: "Rol {count} belgidan uzun. Uni qisqartiring.",
  },
  "error.marketplace.templateNoInstructions": "Agentni nashr etishdan oldin unga koʻrsatmalar qoʻshing.",
  "error.marketplace.templateInstructions": {
    one: "Koʻrsatmalar {count} belgidan uzun. Ularni qisqartiring.",
    other: "Koʻrsatmalar {count} belgidan uzun. Ularni qisqartiring.",
  },
  "error.marketplace.templateAvatar": "Ushbu agentning avatari yaroqsiz. Uni agent sozlamalarida qayta tanlang.",
  "error.marketplace.templateSkills": {
    one: "Agent koʻpi bilan {count} ta koʻnikmani nashr etishi mumkin. Baʼzilarini oʻchiring.",
    other: "Agent koʻpi bilan {count} ta koʻnikmani nashr etishi mumkin. Baʼzilarini oʻchiring.",
  },
  "error.marketplace.templateLocalSkills": {
    one: "Agent koʻpi bilan {count} ta mahalliy koʻnikmani nashr etishi mumkin. Baʼzilarini oʻchiring.",
    other: "Agent koʻpi bilan {count} ta mahalliy koʻnikmani nashr etishi mumkin. Baʼzilarini oʻchiring.",
  },
  "error.marketplace.templateSkill":
    "“{name}” koʻnikmasini nashr etib boʻlmaydi. Uning nomi va SKILL.md faylini tekshiring.",
  "error.marketplace.templateRoutines": {
    one: "Agent koʻpi bilan {count} ta muntazam vazifani nashr etishi mumkin. Baʼzilarini oʻchiring.",
    other: "Agent koʻpi bilan {count} ta muntazam vazifani nashr etishi mumkin. Baʼzilarini oʻchiring.",
  },
  "error.marketplace.templateRoutine": {
    one: "“{name}” muntazam vazifasi {count} belgidan oshmaydigan nom va koʻrsatmaga ega boʻlishi kerak.",
    other: "“{name}” muntazam vazifasi {count} belgidan oshmaydigan nom va koʻrsatmaga ega boʻlishi kerak.",
  },
  "error.marketplace.templateRoutineNoName": "nomsiz",
  "error.marketplace.templateTooLarge":
    "Ushbu agent nashr etish uchun juda katta. Uning koʻrsatmalari, koʻnikmalari yoki muntazam vazifalarini qisqartiring.",
  "error.marketplace.linkInvalid": "Agent havolasi yaroqsiz.",
  "error.marketplace.changedSinceOpened":
    "Bu agent siz uni ochganingizdan keyin oʻzgargan. Yangi versiyani koʻrish uchun havolani qayta oching.",
  "error.marketplace.avatarInvalid": "Agent avatari yaroqsiz.",
  "error.marketplace.secretInName":
    "Nashr etishdan oldin nomdan maxfiy maʼlumot yoki elektron pochta manzilini oʻchiring.",
  "error.marketplace.secretInTitle":
    "Nashr etishdan oldin sarlavhadan maxfiy maʼlumot yoki elektron pochta manzilini oʻchiring.",
  "error.marketplace.secretInInstructions":
    "Nashr etishdan oldin koʻrsatmalardan maxfiy maʼlumot yoki elektron pochta manzilini oʻchiring.",
  "error.marketplace.secretInRoutine":
    "Nashr etishdan oldin “{name}” muntazam vazifasidan maxfiy maʼlumot yoki elektron pochta manzilini oʻchiring.",
  "error.marketplace.secretInSkill":
    "Nashr etishdan oldin “{name}” koʻnikmasidan maxfiy maʼlumot yoki elektron pochta manzilini oʻchiring.",
  "error.marketplace.savedSecretInName":
    "Nomdagi biror soʻz OpenBot saqlaydigan parol yoki boshqa maxfiy maʼlumotga mos keladi yoki uni oʻz ichiga oladi. Oʻsha soʻzni yoki maxfiy maʼlumotni oʻzgartiring, soʻng qayta nashr eting.",
  "error.marketplace.savedSecretInTitle":
    "Sarlavhadagi biror soʻz OpenBot saqlaydigan parol yoki boshqa maxfiy maʼlumotga mos keladi yoki uni oʻz ichiga oladi. Oʻsha soʻzni yoki maxfiy maʼlumotni oʻzgartiring, soʻng qayta nashr eting.",
  "error.marketplace.savedSecretInInstructions":
    "Koʻrsatmalardagi biror soʻz OpenBot saqlaydigan parol yoki boshqa maxfiy maʼlumotga mos keladi yoki uni oʻz ichiga oladi. Oʻsha soʻzni yoki maxfiy maʼlumotni oʻzgartiring, soʻng qayta nashr eting.",
  "error.marketplace.savedSecretInRoutine":
    "“{name}” muntazam vazifasidagi biror soʻz OpenBot saqlaydigan parol yoki boshqa maxfiy maʼlumotga mos keladi yoki uni oʻz ichiga oladi. Oʻsha soʻzni yoki maxfiy maʼlumotni oʻzgartiring, soʻng qayta nashr eting.",
  "error.marketplace.savedSecretInSkill":
    "“{name}” koʻnikmasidagi biror soʻz OpenBot saqlaydigan parol yoki boshqa maxfiy maʼlumotga mos keladi yoki uni oʻz ichiga oladi. Oʻsha soʻzni yoki maxfiy maʼlumotni oʻzgartiring, soʻng qayta nashr eting.",
  "error.marketplace.catalogLoadFailed": "Marketplace katalogini yuklab boʻlmadi. Qayta urinib koʻring.",
  "error.marketplace.templateUnreadable":
    "Ushbu ulashilgan agentni oʻqib boʻlmadi. Uning egasi uni oʻchirib tashlagan boʻlishi mumkin.",
} as const satisfies PartialTranslation<typeof source>;
