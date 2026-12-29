import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/liveApp";

export const messages = {
  "liveApp.pause.title": "Este app está tirando uma soneca",
  "liveApp.pause.body": "Tanta gente usou que ele chegou ao limite.",
  "liveApp.pause.opens": "Volta a funcionar",
  "liveApp.pause.note":
    "Você ainda pode abrir o app, mas até lá não dá para jogar com outras pessoas nem enviar respostas.",
  "liveApp.pause.close": "Continuar",
} as const satisfies PartialTranslation<typeof source>;
