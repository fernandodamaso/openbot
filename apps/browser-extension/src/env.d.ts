interface ImportMetaEnv {
  readonly VITE_OPENBOT_API_URL: string;
  readonly VITE_OPENBOT_WEB_URL: string;
  readonly VITE_OPENBOT_X_RULES_URL: string;
  readonly VITE_OPENBOT_ANALYTICS_URL: string;
}

declare const __OPENBOT_X_NOTES__: boolean;

declare var openbotRefTargets: Map<string, { element: WeakRef<HTMLElement>; identity: string }> | undefined;
declare var openbotRefIdentity: ((element: HTMLElement) => string) | undefined;
declare var openbotField: WeakRef<Element> | undefined;
declare var openbotTarget: { element: WeakRef<Element>; cover: WeakRef<Element> | undefined } | undefined;
declare var openbotPressGuard: { missed: () => boolean; end: () => void } | undefined;
declare var openbotOverlayHost: HTMLElement | undefined;
declare var openbotOverlayRaise: ReturnType<typeof setInterval> | undefined;
declare var openbotControlQueue: string[] | undefined;
declare var openbotControlWake: (() => void) | undefined;
declare var openbotControlListening: boolean | undefined;
declare var openbotAgentPress: { x: number; y: number; until: number } | undefined;
declare var openbotAsked: WeakRef<Element> | undefined;
declare var openbotAskFrame:
  | {
      leave: () => void;
      move: (box: { x: number; y: number; width: number; height: number } | null) => void;
    }
  | undefined;
