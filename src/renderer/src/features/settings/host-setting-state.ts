import { useText } from "@openbot/ui/text";
import { createEffect, createStore, onCleanup, untrack } from "solid-js";
import { actionToast } from "../../action-toast";

export interface HostSettingState<Value> {
  readonly value: Value | null;
  readonly pending: boolean;
  readonly error: string | null;
}

export function createHostSetting<Value, Input>(options: {
  serverId: () => string | undefined;
  status: () => unknown;
  read: (serverId: string) => Promise<Value>;
  save: (serverId: string) => (input: Input) => Promise<Value>;
  loadFailed: () => string;
  shows?: (input: Input, current: Value) => Value;
}): {
  state: HostSettingState<Value>;
  control: HostSettingState<Value> & { onChange: (input: Input) => void };
  choose: (input: Input) => Promise<void>;
} {
  const { t, errorMessage } = useText();
  const [state, setState] = createStore<{ value: Value | null; pending: boolean; error: string | null }>({
    value: null,
    pending: false,
    error: null,
  });
  let generation = 0;

  let reads = 0;

  let changedDuringSave = false;

  let confirmed: Value | null = null;
  let waiting = 0;
  let queue: Promise<void> = Promise.resolve();

  const saving = () => state.pending || waiting > 0;

  function load(serverId: string, request: number): void {
    const read = ++reads;
    untrack(() => options.read(serverId)).then(
      (next) => {
        if (request === generation && read === reads && !saving()) {
          confirmed = next;
          setState((draft) => {
            draft.value = next;
            draft.error = null;
          });
        }
      },
      (error: unknown) => {
        if (request === generation && read === reads && !saving())
          setState((draft) => {
            draft.error = errorMessage(error, options.loadFailed());
          });
      },
    );
  }

  createEffect(options.serverId, (serverId) => {
    const current = ++generation;
    changedDuringSave = false;
    confirmed = null;
    waiting = 0;
    setState(() => ({ value: null, pending: false, error: null }));
    if (serverId !== undefined) load(serverId, current);
  });

  onCleanup(() => {
    generation += 1;
  });

  let opened = false;
  createEffect(options.status, () => {
    if (!opened) {
      opened = true;
      return;
    }
    const serverId = untrack(options.serverId);
    if (serverId === undefined) return;
    if (untrack(saving)) changedDuringSave = true;
    else load(serverId, generation);
  });

  function chooseAtOnce(input: Input, shows: (input: Input, current: Value) => Value): Promise<void> {
    const serverId = options.serverId();
    const shown = state.value;
    if (serverId === undefined || shown === null) return Promise.resolve();
    const request = generation;
    const save = options.save(serverId);
    reads++;
    waiting++;
    setState((draft) => {
      draft.value = shows(input, shown);
      draft.error = null;
    });
    queue = queue.then(async () => {
      try {
        const saved = await save(input);
        if (request !== generation) return;
        confirmed = saved;
        setState((draft) => {
          draft.error = null;
        });
      } catch (error) {
        const message = errorMessage(error, t("error.provider.useChangeFailed"));
        if (request === generation)
          setState((draft) => {
            draft.error = message;
          });
        else actionToast.error(message);
      } finally {
        if (request === generation && --waiting === 0) {
          setState((draft) => {
            draft.value = confirmed;
          });
          if (changedDuringSave) {
            changedDuringSave = false;
            load(serverId, request);
          }
        }
      }
    });
    return queue;
  }

  async function choose(input: Input): Promise<void> {
    if (options.shows) return chooseAtOnce(input, options.shows);
    const serverId = options.serverId();
    if (serverId === undefined || state.pending) return;
    const request = generation;
    reads++;
    changedDuringSave = false;
    setState((draft) => {
      draft.pending = true;
      draft.error = null;
    });
    try {
      const saved = await options.save(serverId)(input);
      if (request === generation) {
        confirmed = saved;
        setState((draft) => {
          draft.value = saved;
        });
      }
    } catch (error) {
      if (request === generation)
        setState((draft) => {
          draft.error = errorMessage(error, t("error.provider.useChangeFailed"));
        });
    } finally {
      if (request === generation) {
        setState((draft) => {
          draft.pending = false;
        });
        if (changedDuringSave) {
          changedDuringSave = false;
          load(serverId, request);
        }
      }
    }
  }

  const control = {
    get value() {
      return state.value;
    },
    get pending() {
      return state.pending;
    },
    get error() {
      return state.error;
    },
    onChange: (input: Input) => void choose(input),
  };

  return { state, control, choose };
}
