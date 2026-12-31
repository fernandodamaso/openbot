export interface DictationActivityProps {
  dictationId: string;
  name: string;
  status: string;
  endedLabel: string;
  startedAt: number;
  recording: boolean;
  controls: boolean;
  muted: boolean;
  levels: number[];
  beat: number;
  avatar: string;
  photo: boolean;
  tint: string;
  sendFill: string;
  sendInk: string;
}

export interface DictationActivityCommand {
  action: "mute" | "unmute" | "cancel" | "send";
  dictationId: string;
}

export interface DictationActivityInstance {
  update(props: DictationActivityProps, staleDate: Date): Promise<void>;
  end(): Promise<void>;
}

export interface DictationActivityNative {
  start(props: DictationActivityProps, staleDate: Date): DictationActivityInstance;
  endAll(): void;
  onCommand(receive: (command: DictationActivityCommand) => void): () => void;
}

export type DictationActivityLoader = () => DictationActivityNative | null;
