import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/host";

export const messages = {
  "error.host.iceServersMissing": "Vzdálený Signal neposkytl servery ICE.",
  "error.host.keyRotationUnavailable": "Tento server nemůže změnit svůj klíč bez služby účtů.",
  "error.host.keyRotationRefused": "Služba účtů nepřijala nový klíč serveru. Nadále se používá stávající klíč.",
  "error.host.webRtcNotConfigured": "Hostitelská služba WebRTC není nakonfigurována.",
  "error.host.runtimeNotInstalled": "Běhové prostředí vzdálené plochy není nainstalováno.",
  "error.host.setupUnavailable": "Nastavení oprávnění není dostupné.",
  "error.host.accountChangedDuringUpdate": "Během aktualizace tohoto serveru se změnil přihlášený účet.",
  "error.host.nameBeforePublish": "Před publikováním tento OpenBot pojmenujte.",
  "error.host.memberNotFound": "Vzdálený člen neexistuje.",
  "error.host.publishBeforeInvite": "Před vytvořením pozvánky nastavte tento OpenBot jako veřejný.",
  "error.host.teamAccessUnavailable": "Váš přístup k týmu není dostupný.",
  "error.host.ownerIdentityUnavailable": "Identita vlastníka hostitele není dostupná.",
  "error.host.reserveAddressFailed": "Nepodařilo se rezervovat veřejnou adresu.",
  "error.host.publishFailed": "Tento OpenBot se nepodařilo publikovat.",
  "error.host.mobileConnectPublishFailed": "Tento OpenBot se nepodařilo publikovat pro Mobile Connect.",
  "error.host.mobileConnectHostChanged": "Hostitel Mobile Connect se změnil. Zkuste to znovu.",
  "error.host.mobileConnectHostMismatch": "Váš účet má pro tento server jiný klíč. Zkuste to znovu.",
  "error.host.noServer": "V tomto počítači není žádný server, který by bylo možné změnit.",
  "error.host.identityLocalOnly": "Název a logo serveru lze změnit pouze v počítači, na kterém běží.",
  "error.host.timezoneInvalid": "Toto časové pásmo není známé.",
  "error.host.signalHomeUnknown": "Tento server Signal není dostupný.",
  "error.host.turnLimitInvalid": "Tento limit vlákna není platný.",
  "error.host.agentLimitInvalid": "Tento limit agentů není platný.",
  "error.host.maintenanceInterrupted":
    "Údržba hostitele byla přerušena. Před opakováním ověřte aplikaci a resetujte stav hostitele.",
  "error.host.updateFailed":
    "Aktualizace hostitele selhala během fáze {phase}. Před resetováním stavu ověřte vlastnictví balíčku, podpis, stav tenantů a volné místo na disku.",
  "error.host.tenantsNotIdle": "Tenanti nezůstali nečinní po dobu pěti minut během dvou hodin.",
  "error.host.tenantShutdownTimeout": "Vypršel časový limit pro vypnutí tenanta. Nahrazení aplikace nebylo spuštěno.",
  "error.host.tenantHealthMissing":
    "Hlášení o stavu tenantů po restartu chybí nebo vykazují chybu. Před další aktualizací zkontrolujte relace tenantů.",
  "error.host.sharedInstructionsInvalid": "Tento text není platný nebo je příliš dlouhý.",
  "error.host.personalityInvalid": "Tento styl odpovědí není známý.",
} as const satisfies PartialTranslation<typeof source>;
