import { makeWASocket } from "@openbot/whatsapp/baileys";
import { makeOpenBotSignalRepository } from "@openbot/whatsapp/signal-repository";
import type { LazyWhatsAppBundle } from "../messaging-service";
import { WhatsAppConnect } from "./whatsapp-connect";
import { whatsAppDriver } from "./whatsapp-driver";
import { WhatsAppRuntime } from "./whatsapp-runtime";

export function createWhatsAppBundle(root: string): LazyWhatsAppBundle {
  const runtime = new WhatsAppRuntime({
    root,
    createSocket: (config) => makeWASocket(config),
    makeSignalRepository: makeOpenBotSignalRepository,
  });
  return { runtime, driver: whatsAppDriver({ runtime }), WhatsAppConnect };
}

export { WhatsAppConnect };
