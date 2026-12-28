import { SheetPageStack } from "@/shared/components/sheet-page-stack";
import { useText } from "@/shared/lib/text";

export default function MemoryChangesLayout() {
  const { t } = useText();
  return <SheetPageStack title={t("mobile.app.route.memoryChanges")} />;
}
