import { type Accessor, createContext } from "solid-js";

export const GameActionsSlot = createContext<Accessor<HTMLElement | undefined>>(() => undefined);

export const GameStatusSlot = createContext<Accessor<HTMLElement | undefined>>(() => undefined);
