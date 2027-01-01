import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/link";

export const messages = {
  "mobile.link.connectFailed": "OpenBot se nemohl připojit. Zkuste to znovu.",
  "mobile.link.invite.signInTitle": "Přihlaste se pro připojení k tomuto serveru",
  "mobile.link.invite.signInDescription":
    "Naskenujte QR kód v OpenBotu na svém počítači. Poté si budete moci pozvánku zkontrolovat.",
  "mobile.link.invite.cancel": "Zrušit pozvánku",
  "mobile.link.pairing.title": "Připojit tento telefon",
  "mobile.link.pairing.alreadySignedIn": "Už jste přihlášeni. Před připojením jiného účtu se odhlaste v Nastavení.",
  "mobile.link.pairing.description":
    "Pokračujte jen tehdy, pokud jste si tento odkaz Mobile Connect vyžádali na svém počítači.",
  "mobile.link.pairing.accountService":
    "Tento odkaz se připojuje ke službě účtů na adrese {origin}, nikoli ke službě účtů OpenBot.",
  "mobile.link.pairing.connect": "Připojit",
  "mobile.link.plugin.title": "Otevřít stránku pluginu",
  "mobile.link.plugin.description": "Zobrazit tento plugin na webu OpenBot.",
  "mobile.link.plugin.openFailed": "Nepodařilo se otevřít stránku pluginu.",
  "mobile.link.plugin.view": "Zobrazit plugin",
  "mobile.link.email.title": "Otevřete tento e-mail na počítači",
  "mobile.link.email.description":
    "OpenBot nyní nemůže tento e-mail na telefonu otevřít. Místo toho jej můžete otevřít v prohlížeči.",
  "mobile.link.email.browser": "Otevřít v prohlížeči",
  "mobile.link.email.openFailed": "Nepodařilo se otevřít e-mail v prohlížeči.",
  "mobile.link.chat.signInTitle": "Přihlaste se pro otevření tohoto chatu",
  "mobile.link.chat.signInDescription": "Naskenujte QR kód v OpenBotu na svém počítači. Chat se poté otevře.",
  "mobile.link.chat.noServer": "Nejste členem serveru OpenBot, na kterém je tento chat.",
  "mobile.link.chat.localOnly": "Tento odkaz funguje jen na počítači, na kterém byl zkopírován.",
  "mobile.link.unavailable.title": "Odkaz není dostupný",
  "mobile.link.unavailable.description":
    "Tento odkaz je neplatný, už není dostupný nebo není v mobilní aplikaci podporován.",
  "mobile.link.unavailable.home": "Přejít na úvod",
  "mobile.link.template.signInTitle": "Přihlaste se pro přidání tohoto agenta",
  "mobile.link.template.signInDescription":
    "Naskenujte QR kód v OpenBotu na svém počítači. Poté si budete moci agenta před přidáním prohlédnout.",
  "mobile.link.template.loading": "Načítání agenta…",
  "mobile.link.template.creator": "Autor: {name}",
  "mobile.link.template.section.instructions": "Pokyny",
  "mobile.link.template.section.skills": "Dovednosti",
  "mobile.link.template.section.noSkills": "Žádné dovednosti.",
  "mobile.link.template.section.routines": "Rutiny",
  "mobile.link.template.section.noRoutines": "Žádné rutiny.",
  "mobile.link.template.skill.local": "Místní dovednost (jen SKILL.md)",
  "mobile.link.template.skill.marketplace": "Dovednost z Marketplace, verze {version}",
  "mobile.link.template.server.title": "Přidat na server",
  "mobile.link.template.server.footer": "Zobrazují se pouze servery, na kterých jste vlastník nebo správce.",
  "mobile.link.template.server.updateRequired": "Pro přidávání sdílených agentů aktualizujte OpenBot na tomto serveru.",
  "mobile.link.template.server.none": "Pro přidání sdíleného agenta musíte být vlastníkem nebo správcem serveru.",
  "mobile.link.template.install.action": "Přidat agenta",
  "mobile.link.template.install.pending": "Přidávání…",
  "mobile.link.template.install.failed": "Agenta se nepodařilo přidat.",
  "mobile.link.template.notFound.title": "Agent nenalezen",
  "mobile.link.template.notFound.description": "Tento sdílený agent neexistuje nebo jej jeho autor stáhl z publikace.",
  "mobile.link.template.error.title": "Agenta se nepodařilo načíst",
  "mobile.link.template.error.loadFailed": "Sdíleného agenta se nepodařilo přečíst. Zkuste to znovu.",
  "mobile.link.template.error.unsupported":
    "Tento server nemůže přidávat sdílené agenty. Aktualizujte OpenBot na počítači, kde server běží.",
  "mobile.link.mcpInstall.signInTitle": "Přihlaste se pro přidání tohoto MCP serveru",
  "mobile.link.mcpInstall.signInDescription":
    "Naskenujte QR kód v OpenBotu na svém počítači. Poté si budete moci MCP server před přidáním zkontrolovat.",
  "mobile.link.mcpInstall.description": "Externí odkaz žádá o přidání MCP serveru {name} na adrese {url}.",
  "mobile.link.mcpInstall.notSaved":
    "OpenBot nic neuloží, dokud nezkontrolujete údaje a na další stránce neklepnete na Přidat. Pokračujte jen tehdy, pokud tomuto odkazu důvěřujete.",
  "mobile.link.mcpInstall.server.title": "Přidat na server",
  "mobile.link.mcpInstall.server.footer": "Zobrazují se pouze servery, na kterých můžete spravovat MCP servery.",
  "mobile.link.mcpInstall.server.none":
    "Na svých serverech nemůžete přidávat MCP servery. Požádejte vlastníka nebo správce, případně aktualizujte OpenBot na serveru.",
  "mobile.link.mcpInstall.refused.title": "Tento MCP server nelze přidat",
  "mobile.link.mcpInstall.refused.config": "Tento odkaz je poškozený nebo má formát, který OpenBot neumí přečíst.",
  "mobile.link.mcpInstall.refused.name": "Tento odkaz neobsahuje platný název serveru.",
  "mobile.link.mcpInstall.refused.stdio":
    "Tento odkaz žádá o spuštění příkazu. Odkazy mohou přidávat pouze vzdálené (HTTP) MCP servery. Chcete-li přidat příkaz, přidejte server ručně v nastavení serveru.",
  "mobile.link.mcpInstall.refused.transport":
    "Tento odkaz používá přenos SSE. Odkazy mohou přidávat pouze MCP servery, které používají Streamable HTTP.",
  "mobile.link.mcpInstall.refused.credentials":
    "Tento odkaz obsahuje hlavičky nebo proměnné prostředí, například klíče. OpenBot je z odkazů nepřebírá. Přidejte server ručně.",
  "mobile.link.mcpInstall.refused.url": "Tento odkaz neobsahuje platnou adresu serveru http nebo https.",
} as const satisfies PartialTranslation<typeof source>;
