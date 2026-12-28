import { SheetPageStack } from "@/shared/components/sheet-page-stack";
import { useText } from "@/shared/lib/text";

export const unstable_settings = { anchor: "index" };

export default function PinnedMessagesLayout() {
  const { t } = useText();
  return <SheetPageStack title={t("mobile.app.route.pinnedMessages")} />;
}
