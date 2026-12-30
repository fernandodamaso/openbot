import { IPC_ENDPOINTS } from "@openbot/contracts/ipc";
import { expect, it, vi } from "vitest";
import { bridge } from "./electron-bridge-mock";

vi.mock("electron", async () => (await import("./electron-bridge-mock")).electronMock);

import "./index";

const send = (payload: unknown) => {
  for (const handler of bridge.listeners.get(IPC_ENDPOINTS.computerUse.highlightPlacement.channel) ?? [])
    handler(null, payload);
};

const placement = {
  id: "agent-a",
  x: 10,
  y: 20,
  width: 800,
  height: 600,
  cornerRadius: 12,
  windowTitle: "Notes",
  cursor: { x: 40, y: 60 },
  covered: [{ x: 100, y: 200, width: 300, height: 400 }],
};

const other = { ...placement, id: "agent-b", x: 900, cursor: null, covered: [] };

const named = { ...other, id: "agent-c", agent: { name: "Scout", color: "#3b93f0" } };

const pressed = { ...placement, id: "agent-d", cursor: { x: 40, y: 60, pressedAt: 1_765_000_000_000 } };

it("delivers the placements of each agent and refuses a list that has an invalid placement", () => {
  if (!bridge.api.current) throw new Error("The preload API was not exposed.");
  const drawn = vi.fn();
  const stop = bridge.api.current.computerUse.onHighlightPlacement(drawn);

  const dragFrom = { x: 15, y: 25, durationMs: 240 };
  const drag = { ...pressed, cursor: { ...pressed.cursor, dragFrom } };
  const rapid = { ...pressed, cursor: { ...pressed.cursor, rapid: true } };
  const glide = { ...named, id: "agent-e", cursorOnly: true, cursor: drag.cursor };
  send([placement, other, named, pressed, drag, rapid, glide]);
  expect(drawn).toHaveBeenCalledWith([placement, other, named, pressed, drag, rapid, glide]);
  for (const cursorOnly of [false, null, 1, "true"]) {
    expect(() => send([{ ...glide, cursorOnly }])).toThrow("Invalid Computer Use highlight placement.");
  }
  for (const cursor of [
    { ...pressed.cursor, rapid: 1 },
    { ...placement.cursor, rapid: true },
    { ...drag.cursor, rapid: true },
  ]) {
    expect(() => send([{ ...placement, cursor }])).toThrow("Invalid Computer Use highlight placement.");
  }
  for (const invalid of [
    null,
    { ...dragFrom, x: NaN },
    { ...dragFrom, y: Infinity },
    { ...dragFrom, durationMs: -1 },
    { ...dragFrom, durationMs: 10001 },
  ]) {
    expect(() => send([{ ...pressed, cursor: { ...pressed.cursor, dragFrom: invalid } }])).toThrow(
      "Invalid Computer Use highlight placement.",
    );
  }
  expect(() => send([{ ...placement, cursor: { x: 1, y: 2, dragFrom } }])).toThrow(
    "Invalid Computer Use highlight placement.",
  );

  expect(() => send(placement)).toThrow("Invalid Computer Use highlight placement.");
  expect(() => send([{ ...placement, id: 7 }])).toThrow("Invalid Computer Use highlight placement.");
  expect(() => send([{ ...placement, width: "wide" }])).toThrow("Invalid Computer Use highlight placement.");
  expect(() => send([other, { ...placement, windowTitle: undefined }])).toThrow(
    "Invalid Computer Use highlight placement.",
  );
  expect(() => send([{ ...placement, cursor: { x: 40 } }])).toThrow("Invalid Computer Use highlight placement.");
  expect(() => send([{ ...placement, cursor: { x: 40, y: 60, pressedAt: "now" } }])).toThrow(
    "Invalid Computer Use highlight placement.",
  );
  expect(() => send([{ ...placement, cursor: { x: 40, y: 60, pressedAt: Number.NaN } }])).toThrow(
    "Invalid Computer Use highlight placement.",
  );
  expect(() => send([{ ...placement, covered: {} }])).toThrow("Invalid Computer Use highlight placement.");
  expect(() => send([{ ...placement, covered: [{ x: 100, y: 200, width: 300 }] }])).toThrow(
    "Invalid Computer Use highlight placement.",
  );
  expect(() => send([{ ...named, agent: { name: "Scout" } }])).toThrow("Invalid Computer Use highlight placement.");
  expect(() => send([{ ...named, agent: { name: 7, color: "#3b93f0" } }])).toThrow(
    "Invalid Computer Use highlight placement.",
  );
  expect(() => send([{ ...named, agent: { name: "Scout", color: "red; background: url(x)" } }])).toThrow(
    "Invalid Computer Use highlight placement.",
  );
  expect(() => send([{ ...named, agent: null }])).toThrow("Invalid Computer Use highlight placement.");
  expect(drawn).toHaveBeenCalledTimes(1);

  send([]);
  expect(drawn).toHaveBeenLastCalledWith([]);

  stop();
  send([placement]);
  expect(drawn).toHaveBeenCalledTimes(2);
});

it("accepts only a boolean for OpenBot's Screen Recording access", async () => {
  if (!bridge.api.current) throw new Error("The preload API was not exposed.");
  const { computerUse } = bridge.api.current;
  bridge.invoke.mockResolvedValueOnce(false).mockResolvedValueOnce(true).mockResolvedValueOnce("false");
  await expect(computerUse.hasScreenRecordingAccess()).resolves.toBe(false);
  await expect(computerUse.hasScreenRecordingAccess()).resolves.toBe(true);
  await expect(computerUse.hasScreenRecordingAccess()).rejects.toThrow("Invalid Screen Recording permission.");
});

it("rejects a non-boolean browser profile permission from the main process", async () => {
  if (!bridge.api.current) throw new Error("The preload API was not exposed.");
  const state = { status: "ready", permissions: [], message: null, browserProfileAccess: true };
  bridge.invoke.mockResolvedValueOnce({ ...state, browserProfileAccess: "true" }).mockResolvedValueOnce(state);
  await expect(bridge.api.current.computerUse.getState()).rejects.toThrow("Invalid Computer Use state.");
  await expect(bridge.api.current.computerUse.setBrowserProfileAccess(true)).resolves.toEqual(state);
});
