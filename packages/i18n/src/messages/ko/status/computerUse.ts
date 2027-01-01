import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/status/computerUse";

export const messages = {
  "status.computerUse.driverNotStarted": "컴퓨터 제어 드라이버가 시작되지 않았어요. {reason}",
  "status.computerUse.driverStoppedBeforeAnswer": "컴퓨터 제어 드라이버가 응답하기 전에 중지되었어요.",
  "status.computerUse.driverNoAnswer": "컴퓨터 제어 드라이버가 응답하지 않았어요. {reason}",
  "status.computerUse.driverStopped": "컴퓨터 제어 드라이버가 중지되었어요.",
  "status.computerUse.unsupported": "컴퓨터 제어는 macOS, Windows, Linux에서 사용할 수 있어요.",
  "status.computerUse.driverMissing": "이 OpenBot 빌드에는 컴퓨터 제어 드라이버가 없어요.",
  "status.computerUse.restartServer":
    "두 권한이 모두 켜져 있는데도 macOS가 클릭과 입력을 막고 있어요. 이 Mac의 OpenBot에서 이 서버를 마우스 오른쪽 버튼으로 클릭하고 ‘서버 다시 시작’을 선택하세요. 다시 발생하면 ‘손쉬운 사용’(macOS 27에서는 ‘시스템 및 앱 보호 기능 오버라이드’)에서 OpenBot을 제거하고 다시 추가한 뒤 서버를 다시 시작하세요.",
  "status.computerUse.restartApp":
    "두 권한이 모두 켜져 있는데도 macOS가 클릭과 입력을 막고 있어요. 이 Mac의 OpenBot에서 설정 > 컴퓨터 제어를 열고 ‘OpenBot 다시 시작’을 선택하세요. 다시 발생하면 ‘손쉬운 사용’(macOS 27에서는 ‘시스템 및 앱 보호 기능 오버라이드’)에서 OpenBot을 제거하고 다시 추가한 뒤 OpenBot을 다시 시작하세요.",
  "status.computerUse.inputRefused":
    "이 데스크톱에서는 OpenBot이 다른 앱에서 입력하거나 클릭할 수 없어요. 웹사이트 작업은 에이전트에게 OpenBot 브라우저를 사용하라고 요청하세요.",
  "status.computerUse.progressActing": "이 컴퓨터의 앱을 사용하는 중…",
  "status.computerUse.progressDeciding": "앱에서 다음 단계를 결정하는 중…",
} as const satisfies PartialTranslation<typeof source>;
