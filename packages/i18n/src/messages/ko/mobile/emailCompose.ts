import type { PartialTranslation } from "../../../message";
import type { messages as source } from "../../en/mobile/emailCompose";

export const messages = {
  "mobile.emailCompose.senderReplaced": "{address}에서 보냈어요",
  "mobile.emailCompose.senderReplacedHint":
    "Gmail이 {alias} 주소를 사용하지 않았어요. Gmail의 설정 > 계정 > 다른 주소에서 메일 보내기에서 주소가 추가되고 인증되었는지 확인하세요.",
  "mobile.emailCompose.notInSent": "보낸편지함에 저장되지 않음",
  "mobile.emailCompose.notInSentHint":
    "{recipient} 주소로 이메일을 보냈습니다. 다시 보내지 마세요. OpenBot이 보낸편지함에 사본을 저장하지 못했습니다.",
  "mobile.emailCompose.notInSentCopyHint":
    "{recipient} 주소로 이메일을 보냈습니다. 다시 보내지 마세요. OpenBot이 보낸편지함에 사본을 저장하지 못했습니다. 사본은 보관함에 있습니다.",
  "mobile.emailCompose.notInSentDraftHint":
    "{recipient} 주소로 이메일을 보냈습니다. 다시 보내지 마세요. OpenBot이 보낸편지함에 사본을 저장하지 못했습니다. 마지막으로 저장된 임시본은 보관함에 있습니다.",
  "mobile.emailCompose.savedWithoutAttachments": "첨부 파일 없이 임시 저장했습니다",
  "mobile.emailCompose.saveWithoutAttachments": "첨부 파일 없이 저장",
} as const satisfies PartialTranslation<typeof source>;
