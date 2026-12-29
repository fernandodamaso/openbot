import { type Accessor, createContext, useContext } from "solid-js";

export type ReportUnsavedEdits = (edited: Accessor<boolean>) => void;

export const UnsavedEditsReport = createContext<ReportUnsavedEdits>(() => undefined);

export function useUnsavedEdits(edited: Accessor<boolean>): void {
  useContext(UnsavedEditsReport)(edited);
}
