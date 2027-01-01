import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/shared";

export const messages = {
  "mobile.shared.crop.choose": "Vybrat",
  "mobile.shared.crop.label": "Ořez fotky",
  "mobile.shared.crop.hint": "Tažením fotku posuňte. Sevřením nebo roztažením prstů změňte měřítko.",
  "mobile.shared.splash.loading": "Načítání účtu",
  "mobile.shared.photo.openFailed": "Tuto fotku se nepodařilo otevřít. Zkuste to znovu.",
  "mobile.shared.photo.tooLarge": "OpenBot nedokázal tuto fotku dostatečně zmenšit. Vyberte jednodušší fotku.",
  "mobile.shared.save.changes": "Uložit změny",
  "mobile.shared.permission.openSettings": "Otevřít Nastavení",
  "mobile.shared.permission.notNow": "Teď ne",
  "mobile.shared.permission.camera.title": "Přístup k fotoaparátu je vypnutý",
  "mobile.shared.permission.camera.body":
    "Zapněte fotoaparát pro OpenBot v Nastavení, abyste mohli skenovat kódy a fotit.",
  "mobile.shared.permission.microphone.title": "Mikrofon je vypnutý",
  "mobile.shared.permission.microphone.body":
    "Zapněte mikrofon pro OpenBot v Nastavení, abyste mohli diktovat a mluvit.",
  "mobile.shared.permission.photos.title": "Přístup k fotkám je vypnutý",
  "mobile.shared.permission.photos.body":
    "Zapněte přístup k fotkám pro OpenBot v Nastavení, abyste mohli ukládat a přikládat fotky.",
  "mobile.shared.permission.notifications.title": "Oznámení jsou vypnutá",
  "mobile.shared.permission.notifications.body":
    "Zapněte oznámení pro OpenBot v Nastavení, abyste dostávali odpovědi a požadavky.",
  "mobile.shared.permission.location.title": "Přístup k poloze je vypnutý",
  "mobile.shared.permission.location.body":
    "Zapněte přístup k poloze pro OpenBot v Nastavení, abyste mohli sdílet svou polohu.",
  "mobile.shared.unavailable.permissionTitle": "Není k dispozici pro vaši roli",
  "mobile.shared.unavailable.permissionBody": "Zeptejte se vlastníka nebo správce tohoto serveru.",
  "mobile.shared.unavailable.updateTitle": "Tento server potřebuje aktualizaci",
  "mobile.shared.unavailable.updateBody":
    "Aktualizujte OpenBot na tomto serveru, abyste to mohli používat na telefonu.",
  "mobile.shared.unavailable.offlineTitle": "Tento server je offline",
  "mobile.shared.unavailable.offlineBody": "Zobrazí se, jakmile se server připojí.",
} as const satisfies PartialTranslation<typeof source>;
