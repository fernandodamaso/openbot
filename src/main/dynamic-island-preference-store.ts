import {
  DEFAULT_DYNAMIC_ISLAND_PREFERENCE,
  DYNAMIC_ISLAND_SIZE_LIMITS,
  type DynamicIslandDisplayPosition,
  type DynamicIslandPreference,
  isDynamicIslandPositions,
  isDynamicIslandServerVisibility,
  isDynamicIslandSizePercent,
} from "@openbot/contracts/ipc";
import { isBoolean, isDynamicRecord } from "@openbot/contracts/runtime-values";
import { Effect } from "effect";
import { isMissingFileError } from "../backend/file-errors";
import { type PreferenceFileFailure, readPreferenceFile, writePreferenceFile } from "./preference-file";

function clonePositions(positions: readonly DynamicIslandDisplayPosition[]): DynamicIslandDisplayPosition[] {
  return positions.map((position) => ({
    displayId: position.displayId,
    x: position.x,
    y: position.y,
    ...(position.bounds ? { bounds: { ...position.bounds } } : {}),
  }));
}

export function cloneDynamicIslandPreference(preference: DynamicIslandPreference): DynamicIslandPreference {
  return {
    ...preference,
    serverVisibility: { ...preference.serverVisibility },
    positions: clonePositions(preference.positions),
  };
}

export const readDynamicIslandPreference = Effect.fn("readDynamicIslandPreference")(
  (path: string, defaults: DynamicIslandPreference = DEFAULT_DYNAMIC_ISLAND_PREFERENCE) =>
    readPreferenceFile(path, (parsed): DynamicIslandPreference => {
      if (!isDynamicRecord(parsed) || !isBoolean(parsed.enabled)) {
        return cloneDynamicIslandPreference(defaults);
      }
      if (parsed.version === 1) return { ...cloneDynamicIslandPreference(defaults), enabled: parsed.enabled };
      if (parsed.version === 2 && isBoolean(parsed.hapticsEnabled)) {
        return {
          ...cloneDynamicIslandPreference(defaults),
          enabled: parsed.enabled,
          hapticsEnabled: parsed.hapticsEnabled,
        };
      }
      if (
        parsed.version !== 3 ||
        !isBoolean(parsed.hapticsEnabled) ||
        !isBoolean(parsed.idleVisible) ||
        !isBoolean(parsed.additionalDisplaysEnabled)
      ) {
        return cloneDynamicIslandPreference(defaults);
      }
      return {
        enabled: parsed.enabled,
        hapticsEnabled: parsed.hapticsEnabled,
        idleVisible: parsed.idleVisible,
        additionalDisplaysEnabled: parsed.additionalDisplaysEnabled,
        widthPercent: isDynamicIslandSizePercent(parsed.widthPercent, DYNAMIC_ISLAND_SIZE_LIMITS.widthPercent)
          ? parsed.widthPercent
          : defaults.widthPercent,
        heightPercent: isDynamicIslandSizePercent(parsed.heightPercent, DYNAMIC_ISLAND_SIZE_LIMITS.heightPercent)
          ? parsed.heightPercent
          : defaults.heightPercent,
        ...(isDynamicIslandServerVisibility(parsed.serverVisibility) && isBoolean(parsed.newServersVisible)
          ? { serverVisibility: { ...parsed.serverVisibility }, newServersVisible: parsed.newServersVisible }
          : { serverVisibility: {}, newServersVisible: defaults.newServersVisible }),
        positions: isDynamicIslandPositions(parsed.positions)
          ? clonePositions(parsed.positions)
          : clonePositions(defaults.positions),
      };
    }).pipe(
      Effect.catch((failure) => {
        const error = failure.cause;
        if (isMissingFileError(error) || error instanceof SyntaxError)
          return Effect.succeed(cloneDynamicIslandPreference(defaults));
        return Effect.fail(failure);
      }),
    ),
);

export function writeDynamicIslandPreference(
  path: string,
  preference: DynamicIslandPreference,
): Effect.Effect<DynamicIslandPreference, PreferenceFileFailure> {
  return Effect.gen(function* () {
    const cloned = cloneDynamicIslandPreference(preference);
    yield* writePreferenceFile(path, { version: 3, ...cloned });
    return cloneDynamicIslandPreference(cloned);
  });
}
