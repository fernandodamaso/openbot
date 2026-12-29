import { createContext, type PropsWithChildren, useContext } from "react";
import { DisclosurePanel } from "@/shared/components/disclosure";
import { isAndroid } from "@/shared/lib/platform";
import { useKeptOpen } from "./use-kept-open";

const ROWS_BELOW_LAG_FRAMES = isAndroid ? 2 : 1;

export const FoldToggleContext = createContext<(() => void) | null>(null);

export function useChatFold(key: string, initial: boolean, onChange?: (open: boolean) => void) {
  const [open, setOpen] = useKeptOpen(key, initial);
  const holdPosition = useContext(FoldToggleContext);
  const toggle = () => {
    holdPosition?.();
    onChange?.(!open);
    setOpen(!open);
  };
  return { open, toggle };
}

export function ChatFoldPanel({ open, className, children }: PropsWithChildren<{ open: boolean; className?: string }>) {
  return (
    <DisclosurePanel open={open} className={className} keepMounted contentLagFrames={ROWS_BELOW_LAG_FRAMES}>
      {children}
    </DisclosurePanel>
  );
}
