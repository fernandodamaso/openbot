import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/computerUse";

export const messages = {
  "error.computerUse.noAppToDrag": "Esta versão do OpenBot não tem nenhum aplicativo para arrastar.",
  "error.computerUse.helpWindowChanged": "A janela de ajuda de permissões mudou antes de o arrasto começar.",
  "error.computerUse.noAppToShow": "Esta versão do OpenBot não tem nenhum aplicativo para mostrar.",
  "error.computerUse.screenModel":
    "O Glide precisa de um modelo disponível do Codex, Claude ou Gemini que possa ler imagens.",
  "error.computerUse.assistantFailed": "O assistente não conseguiu concluir esta etapa. Tente novamente.",
  "error.computerUse.noAnswer": "O modelo não respondeu. Diga de novo, por favor.",
  "error.computerUse.signedOut": "A conta de IA está desconectada. Entre novamente no OpenBot.",
  "error.computerUse.busy": "O OpenBot está ocupado com outros pedidos. Tente novamente em instantes.",
  "error.computerUse.overloaded": "O modelo está ocupado agora. Tente novamente em instantes.",
  "error.computerUse.offline": "Não consigo acessar o modelo. Verifique a conexão com a internet.",
  "error.computerUse.permissionRequest":
    "Verifique a solicitação de permissão do sistema. O OpenBot parou e esvaziou a fila.",
  "error.computerUse.queueFull": "A fila está cheia. Aguarde a conclusão de um pedido.",
  "error.computerUse.enable":
    "Ative o controle do computador no OpenBot e permita o acesso à tela para controlar os aplicativos.",
  "error.computerUse.changed": "A janela de destino mudou. Diga o que fazer agora.",
  "error.computerUse.promptInTheWay": "Uma mensagem do macOS cobre esse ponto. Responda a ela e peça de novo.",
  "error.computerUse.backgroundDrag": "Não posso arrastar nesta janela sem mover seu ponteiro. Interrompi a ação.",
  "error.computerUse.protectedApp":
    "Não posso controlar o OpenBot, gerenciadores de senhas, terminais nem configurações e ferramentas do sistema. Faça esta etapa por conta própria.",
  "error.computerUse.limit": "Pausei esta tarefa. Peça para eu continuar.",
  "error.computerUse.noDriver": "Este computador não tem um driver do Uso do computador.",
  "error.computerUse.socketPathTooLong":
    "O caminho do socket do Uso do computador tem {length} caracteres, e este sistema permite {limit}.",
  "error.computerUse.socketDirectoryNotDirectory":
    "O diretório do socket do Uso do computador {path} não é um diretório.",
  "error.computerUse.socketDirectoryOtherOwner":
    "O diretório do socket do Uso do computador {path} pertence a outro usuário.",
  "error.computerUse.socketDirectoryShared":
    "O diretório do socket do Uso do computador {path} está aberto a outros usuários.",
  "error.computerUse.socketNotReady": "Ele não aceitou uma conexão em {seconds} segundos. {reason}",
  "error.computerUse.stoppedByUser":
    "O usuário parou o Uso do computador deste agente. Não use o Uso do computador de novo neste turno.",
  "error.computerUse.pressUnconfirmed":
    "{detail}. O app não confirmou este clique, então ele pode já ter tido efeito. Antes de clicar de novo, leia a janela e confira o resultado, por exemplo a fila de impressão.",
} as const satisfies PartialTranslation<typeof source>;
