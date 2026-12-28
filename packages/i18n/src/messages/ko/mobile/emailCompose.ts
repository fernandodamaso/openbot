import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/emailCompose";

export const messages = {
  "mobile.emailCompose.senderReplaced": "{address}에서 보냈어요",
  "mobile.emailCompose.senderReplacedHint":
    "Gmail이 {alias} 주소를 사용하지 않았어요. Gmail의 설정 > 계정 > 다른 주소에서 메일 보내기에서 주소가 추가되고 인증되었는지 확인하세요.",
  "mobile.emailCompose.savedWithoutAttachments": "첨부 파일 없이 임시 저장했습니다",
  "mobile.emailCompose.saveWithoutAttachments": "첨부 파일 없이 저장",
} as const satisfies PartialTranslation<typeof source>;
