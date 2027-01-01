import type { BrowserServerComputer } from "@openbot/contracts/ipc";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
  Monitor,
  Switch,
} from "@openbot/ui";
import { createSignal } from "solid-js";
import { useText } from "../../text";
import { browserComputerName } from "./BrowserProxies";

export interface BrowserServerComputerOptions {
  computer: BrowserServerComputer | null;
  canTurnOn: boolean;
  onChange: (on: boolean) => Promise<void>;
}

interface BrowserServerComputerProps {
  options: BrowserServerComputerOptions;
}

export function useBrowserServerComputerText() {
  const { t } = useText();
  return {
    label: (options: BrowserServerComputerOptions): string =>
      options.computer && !options.computer.mine
        ? t("agentSettings.browserComputer.memberLabel")
        : t("agentSettings.browserComputer.label"),
    status: (options: BrowserServerComputerOptions): string => {
      if (options.computer) {
        const computer = browserComputerName(options.computer, t);
        return options.computer.online
          ? t("agentSettings.browserComputer.online", { computer })
          : t("agentSettings.browserComputer.offline", { computer });
      }
      return options.canTurnOn
        ? t("agentSettings.browserComputer.off")
        : t("agentSettings.browserComputer.desktopOnly");
    },
  };
}

export function BrowserServerComputerSwitch(props: BrowserServerComputerProps) {
  const text = useBrowserServerComputerText();
  const [next, setNext] = createSignal<boolean | undefined>(undefined);

  async function change(on: boolean): Promise<void> {
    setNext(on);
    try {
      await props.options.onChange(on);
    } finally {
      setNext(undefined);
    }
  }

  return (
    <Switch
      aria-label={text.label(props.options)}
      checked={next() ?? props.options.computer !== null}
      disabled={next() !== undefined || (props.options.computer === null && !props.options.canTurnOn)}
      onChange={(on) => void change(on)}
    />
  );
}

export function BrowserServerComputerCard(props: BrowserServerComputerProps) {
  const text = useBrowserServerComputerText();
  return (
    <ItemGroup class="settings-modal-card" surface="subtle">
      <Item>
        <ItemMedia class="browser-proxy-icon">
          <Monitor aria-hidden="true" />
        </ItemMedia>
        <ItemContent>
          <ItemTitle>{text.label(props.options)}</ItemTitle>
          <ItemDescription role="status">{text.status(props.options)}</ItemDescription>
        </ItemContent>
        <ItemActions>
          <BrowserServerComputerSwitch options={props.options} />
        </ItemActions>
      </Item>
    </ItemGroup>
  );
}
