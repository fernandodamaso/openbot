import { SheetPageStack } from "@/shared/components/sheet-page-stack";
import { useText } from "@/shared/lib/text";

export default function TurnThinkingLayout() {
  const { t } = useText();
  return <SheetPageStack title={t("mobile.app.route.thinking")} />;
}
