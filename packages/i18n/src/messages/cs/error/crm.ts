import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/crm";

export const messages = {
  "error.crm.serverTooOld": "Tento server nepodporuje CRM. Aktualizujte OpenBot v počítači, na kterém běží.",
  "error.crm.tooLargeToSend": "Tato stránka CRM je příliš velká na odeslání tomuto klientovi.",
  "error.crm.customerMissing": "Tento zákazník už neexistuje.",
  "error.crm.planMissing": "Tento tarif už neexistuje.",
  "error.crm.paymentMissing": "Tato platba už neexistuje.",
  "error.crm.tagMissing": "Tento štítek už neexistuje.",
  "error.crm.statusMissing": "Tento stav už neexistuje.",
  "error.crm.proposalMissing": "Tento návrh už neexistuje nebo o něm už bylo rozhodnuto.",
  "error.crm.tagExists": "Štítek s tímto názvem už existuje.",
  "error.crm.statusExists": "Stav s tímto názvem už existuje.",
  "error.crm.builtinStatus": "Vestavěný stav nelze přejmenovat ani smazat.",
  "error.crm.tooManyStatuses": "CRM má maximální počet stavů. Nejprve některý stav smažte.",
  "error.crm.tooManyTags": "CRM má maximální počet štítků. Nejprve některý štítek smažte.",
  "error.crm.tooManyPlans": "Tento zákazník má maximální počet tarifů. Nejprve některý tarif smažte.",
  "error.crm.paymentPaid": "Tato platba je uhrazena. Nejprve ji označte jako neuhrazenou.",
  "error.crm.splitTotal": "Části musí v součtu odpovídat částce platby.",
  "error.crm.planEndsBeforeStart": "Tarif nemůže skončit dříve, než začne.",
  "error.crm.currencyInUse": "Nelze změnit měnu zákazníka, který má tarify nebo platby.",
  "error.crm.badCursor": "Tato stránka už není platná. Načtěte seznam znovu.",
  "error.crm.invalidChange": "Tato změna není platná.",
  "error.crm.agentNotAllowed":
    "Tento agent nemůže používat CRM. Vlastník nebo správce mu může přístup povolit: otevřete stránku CRM, klikněte na Návrhy, klikněte na tlačítko s počtem agentů a pro tohoto agenta vyberte Navrhovat změny.",
  "error.crm.tooManyProposals": "Na rozhodnutí čeká příliš mnoho návrhů. Počkejte, až o nich někdo rozhodne.",
  "error.crm.amountInvalid": "Zadejte částku jako číslo, například 129.00.",
  "error.crm.amountDecimals": "Částka má pro měnu {currency} příliš mnoho desetinných míst.",
  "error.crm.fieldPrivate": "Toto pole je soukromé. Agenti ho nemohou číst ani podle něj filtrovat.",
  "error.crm.sourceOwned":
    "Tento řádek spravuje Stripe. Změňte ho ve Stripe; CRM změnu získá při příští synchronizaci.",
  "error.crm.sourceConnected": "Stripe je už k tomuto CRM připojen.",
  "error.crm.sourceMissing": "Toto připojení Stripe už neexistuje.",
  "error.crm.sourceSecretKey":
    "Toto je tajný klíč, který může měnit váš účet Stripe. Vytvořte omezený klíč pouze s oprávněním ke čtení.",
  "error.crm.sourceInvalidKey": "Stripe tento klíč nepřijímá. Zkopírujte omezený klíč znovu.",
  "error.crm.sourcePermission":
    "Tento klíč nemůže číst zákazníky, faktury, předplatná, události a produkty. Udělte mu k nim oprávnění ke čtení.",
  "error.crm.sourceRateLimited": "Stripe obdržel příliš mnoho požadavků. Zkuste to znovu za minutu.",
  "error.crm.sourceNetwork": "OpenBot se nemůže připojit ke Stripe. Zkontrolujte připojení k internetu.",
  "error.crm.sourceFailed": "Stripe odeslal odpověď, kterou OpenBot nedokáže přečíst. Zkuste to později.",
  "error.crm.sourceKeySaveFailed": "OpenBot nemůže v tomto počítači uložit klíč Stripe.",
  "error.crm.off": "CRM je vypnuto. Vlastník nebo správce ho může zapnout v Nastavení serveru > Experimentální.",
  "error.crm.settingsSaveFailed": "OpenBot nemůže na tomto serveru uložit nastavení CRM.",
} as const satisfies PartialTranslation<typeof source>;
