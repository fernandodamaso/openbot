import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/liveApp";

export const messages = {
  "liveApp.pause.title": "Aplikasi ini sedang tidur siang",
  "liveApp.pause.body": "Begitu banyak orang memakainya sampai mencapai batasnya.",
  "liveApp.pause.opens": "Aktif lagi",
  "liveApp.pause.note":
    "Anda tetap bisa membuka aplikasi ini, tetapi belum bisa bermain dengan orang lain atau mengirim jawaban sampai saat itu.",
  "liveApp.pause.close": "Lanjutkan",
} as const satisfies PartialTranslation<typeof source>;
