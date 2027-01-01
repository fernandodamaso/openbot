import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/error/computerUse";

export const messages = {
  "error.computerUse.noAppToDrag": "이 OpenBot 빌드에는 끌어올 애플리케이션이 없어요.",
  "error.computerUse.helpWindowChanged": "끌기를 시작하기 전에 권한 도움말 창이 바뀌었어요.",
  "error.computerUse.noAppToShow": "이 OpenBot 빌드에는 표시할 애플리케이션이 없어요.",
  "error.computerUse.screenModel":
    "Glide에는 이미지를 읽을 수 있는 사용 가능한 Codex, Claude 또는 Gemini 모델이 필요합니다.",
  "error.computerUse.assistantFailed": "어시스턴트가 이 단계를 완료하지 못했습니다. 다시 시도하세요.",
  "error.computerUse.noAnswer": "모델이 응답하지 않았습니다. 다시 말씀해 주세요.",
  "error.computerUse.signedOut": "AI 계정이 로그아웃되었습니다. OpenBot에서 다시 로그인해 주세요.",
  "error.computerUse.busy": "OpenBot이 다른 요청을 처리하고 있습니다. 잠시 후 다시 시도해 주세요.",
  "error.computerUse.overloaded": "지금은 모델이 바쁩니다. 잠시 후 다시 시도해 주세요.",
  "error.computerUse.offline": "모델에 연결할 수 없습니다. 인터넷 연결을 확인해 주세요.",
  "error.computerUse.permissionRequest":
    "시스템 권한 요청을 확인하세요. OpenBot이 작업을 중지하고 대기열을 비웠습니다.",
  "error.computerUse.queueFull": "대기열이 가득 찼습니다. 요청이 하나 완료될 때까지 기다리세요.",
  "error.computerUse.enable": "앱을 제어하려면 OpenBot에서 컴퓨터 사용을 켜고 화면 접근을 허용하세요.",
  "error.computerUse.changed": "대상 창이 바뀌었습니다. 다음에 할 작업을 알려 주세요.",
  "error.computerUse.promptInTheWay":
    "macOS 메시지가 그 위치를 가리고 있습니다. 메시지에 응답한 뒤 다시 요청해 주세요.",
  "error.computerUse.backgroundDrag": "이 창에서 드래그하려면 포인터를 움직여야 해서 작업을 멈췄습니다.",
  "error.computerUse.protectedApp":
    "OpenBot, 비밀번호 관리자, 터미널, 시스템 설정과 도구는 제어할 수 없습니다. 이 단계는 직접 진행해 주세요.",
  "error.computerUse.limit": "작업을 일시 중지했습니다. 계속하려면 요청해 주세요.",
  "error.computerUse.noDriver": "이 컴퓨터에는 컴퓨터 제어 드라이버가 없어요.",
  "error.computerUse.socketPathTooLong":
    "컴퓨터 제어 소켓 경로가 {length}자인데, 이 시스템은 {limit}자까지만 허용해요.",
  "error.computerUse.socketDirectoryNotDirectory": "컴퓨터 제어 소켓 디렉터리 {path}은(는) 디렉터리가 아니에요.",
  "error.computerUse.socketDirectoryOtherOwner": "컴퓨터 제어 소켓 디렉터리 {path}은(는) 다른 사용자의 소유예요.",
  "error.computerUse.socketDirectoryShared": "컴퓨터 제어 소켓 디렉터리 {path}은(는) 다른 사용자에게 열려 있어요.",
  "error.computerUse.socketNotReady": "{seconds}초 안에 연결을 받지 못했어요. {reason}",
  "error.computerUse.stoppedByUser":
    "사용자가 이 에이전트의 컴퓨터 제어를 중지했어요. 이번 턴에서는 컴퓨터 제어를 다시 사용하지 마세요.",
  "error.computerUse.pressUnconfirmed":
    "{detail}. 앱이 이 누름을 확인하지 않아서 이미 실행되었을 수 있어요. 다시 누르기 전에 창을 읽고 인쇄 대기열 같은 결과를 확인하세요.",
} as const satisfies PartialTranslation<typeof source>;
