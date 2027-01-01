import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/computerUse";

export const messages = {
  "status.computerUse.driverNotStarted": "O driver do Uso do computador não iniciou. {reason}",
  "status.computerUse.driverStoppedBeforeAnswer": "O driver do Uso do computador parou antes de poder responder.",
  "status.computerUse.driverNoAnswer": "O driver do Uso do computador não respondeu. {reason}",
  "status.computerUse.driverStopped": "O driver do Uso do computador parou.",
  "status.computerUse.unsupported": "O Uso do computador está disponível no macOS, Windows e Linux.",
  "status.computerUse.driverMissing": "Esta versão do OpenBot não inclui o driver do Uso do computador.",
  "status.computerUse.restartServer":
    "O macOS bloqueia cliques e digitação, embora as duas permissões estejam ativadas. No OpenBot deste Mac, clique com o botão direito neste servidor e selecione “Reiniciar servidor”. Se acontecer de novo, remova o OpenBot de “Acessibilidade” (“Ignorar Proteção do Sistema e dos Apps” no macOS 27), adicione-o de novo e reinicie o servidor.",
  "status.computerUse.restartApp":
    "O macOS bloqueia cliques e digitação, embora as duas permissões estejam ativadas. No OpenBot deste Mac, abra Configurações > Uso do computador e selecione “Reiniciar o OpenBot”. Se acontecer de novo, remova o OpenBot de “Acessibilidade” (“Ignorar Proteção do Sistema e dos Apps” no macOS 27), adicione-o de novo e reinicie o OpenBot.",
  "status.computerUse.inputRefused":
    "Nesta área de trabalho, o OpenBot não pode digitar nem clicar em outros apps. Para tarefas em sites, peça ao agente para usar o navegador do OpenBot.",
  "status.computerUse.progressActing": "Usando um app neste computador…",
  "status.computerUse.progressDeciding": "Decidindo a próxima etapa no app…",
} as const satisfies PartialTranslation<typeof source>;
