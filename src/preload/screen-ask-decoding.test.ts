import { AGENT_DOCK_LIMITS, DEFAULT_GLIDE_PREFERENCES, type ScreenAskSnapshot } from "@openbot/contracts/ipc";
import { describe, expect, it } from "vitest";
import {
  decodeScreenAskImage,
  decodeScreenAskLaunch,
  decodeScreenAskModeChange,
  decodeScreenAskReplies,
  decodeScreenAskTarget,
  decodeScreenAssistantView,
  decodeScreenChat,
  decodeScreenSessionStarted,
  decodeScreenShortcuts,
} from "./screen-ask-decoding";

const agent = {
  id: "agent-1",
  name: "Ada",
  title: "Researcher",
  description: "",
  avatarSeed: "agent-1",
  avatarHue: null,
  avatarColor: null,
  avatarUrl: null,
};
const snapshot: ScreenAskSnapshot = {
  workspace: {
    serverId: "local",
    serverName: "Local",
    agentId: agent.id,
    agents: [agent],
    shortcut: null,
    glide: DEFAULT_GLIDE_PREFERENCES,
  },
  image: { bgra: new Uint8Array(2 * 3 * 4), width: 2, height: 3 },
  workArea: { x: 0, y: 30, width: 1440, height: 900 },
  cursor: { x: 100, y: 200 },
};
const target = { agentId: agent.id, serverId: "local", messageId: "message-1" };

describe("screen selection bridge", () => {
  it("passes only bounded drawing, reply and consent data to the overlay", () => {
    const arrow = { id: "guide", kind: "arrow", x: 0, y: 20, x2: 1000, y2: 70, points: [[112, 5]], color: "#10b0dd" };
    const reply = { text: "Good morning.", size: 20, color: "#ffffff" };
    const view = { title: "Guide", busy: true, model: "test", reply, confirmation: null, error: null, marks: [arrow] };
    expect(decodeScreenAssistantView(view)).toEqual(view);
    const themed = { ...view, reply: { ...reply, color: null } };
    expect(decodeScreenAssistantView(themed)).toEqual(themed);
    const panel = { x: 780, y: 40, width: 376, height: 64 };
    const workArea = { x: 0, y: 32, width: 1920, height: 990 };
    const point = { kind: "near", x: 120.5, y: 360 };
    for (const position of [
      point,
      { ...point, side: "below", x2: 190, y2: 402 },
      { kind: "at", x: 0, y: 1000 },
      { kind: "mark", id: "guide", side: "right" },
    ]) {
      const placed = { ...view, reply: { ...reply, position, avoid: [panel] }, replyLayout: { panel, workArea } };
      expect(decodeScreenAssistantView(placed)).toEqual(placed);
    }
    for (const position of [
      null,
      undefined,
      { kind: "mark", id: " " },
      { kind: "mark", id: "x".repeat(49) },
      { kind: "mark", id: "guide", x: 7 },
      { ...point, kind: "drag" },
      { ...point, x: -0.5 },
      { ...point, y: NaN },
      { ...point, x2: 180 },
      { ...point, x2: 90, y2: 390 },
      { ...point, x2: 1001, y2: 420 },
      { ...point, x2: 780, y2: Infinity },
      { ...point, y: "0px" },
      { ...point, actions: [] },
      { ...point, kind: "at", x2: 600, y2: 460 },
      { ...point, side: "top" },
      { ...point, kind: "at", side: "below" },
      { kind: "mark", id: "guide", side: null },
    ])
      expect(() => decodeScreenAssistantView({ ...view, reply: { ...reply, position } })).toThrow();
    const batch = { ...themed, queued: 12 };
    expect(decodeScreenAssistantView(batch)).toEqual(batch);
    expect(decodeScreenAssistantView({ ...view, queued: 0 })).toBeDefined();
    const checklist = {
      ...view,
      marks: [
        { id: "pointer", kind: "pointer", x: 200, y: 300, text: "Ada", color: "#ffbacd" },
        { id: "mark", kind: "point", x: 10.5, y: 15, size: 12, color: "#cc1439" },
        { id: "circle", kind: "ring", x: 0, y: 1000, size: 56, stroke: 3 },
        { id: "check", kind: "check", checked: true, x: 10, y: 15 },
        { id: "item", kind: "label", text: "Draw the face", x: 40, y: 15 },
      ],
    };
    expect(decodeScreenAssistantView(checklist)).toEqual(checklist);
    for (const patch of [
      { busy: 1 },
      { queued: -1 },
      { queued: 1.5 },
      { queued: 13 },
      { queued: ["unsafe"] },
      { queued: 1, message: "extra" },
      { progress: null },
      { commands: [] },
      { panelBottom: 80 },
      { reply: { ...reply, avoid: undefined } },
      { reply: { ...reply, avoid: Array(65).fill(panel) } },
      { reply: { ...reply, avoid: [{ ...panel, width: 0 }] } },
      { reply: { ...reply, avoid: [{ ...panel, command: "click" }] } },
      { replyLayout: undefined },
      { replyLayout: { panel } },
      { replyLayout: { panel, workArea, command: "click" } },
      { replyLayout: { panel: { ...panel, x: -4 }, workArea } },
      { replyLayout: { panel, workArea: { ...workArea, height: 0 } } },
      { replyLayout: { panel, workArea: { ...workArea, text: "extra" } } },
      { reply: { ...reply, color: undefined } },
      { confirmation: { text: "", requestId: "q" } },
      { title: "x".repeat(65) },
      { marks: Array(65).fill(arrow) },
      { reply: { ...reply, color: "url(file:///test)" } },
      { reply: { ...reply, size: 300 } },
    ])
      expect(() => decodeScreenAssistantView({ ...view, ...patch })).toThrow();
    for (const patch of [
      { x: -1 },
      { x2: undefined },
      { x: Infinity },
      { y2: 1001 },
      { points: [[0, 1, 2]] },
      { points: [[0, NaN]] },
      { kind: "script" },
      { kind: "point", size: 5000 },
      { kind: "point", x: -0.5 },
      { kind: "ring", y: NaN },
      { kind: "ring", color: "var(--unknown)" },
      { kind: "pointer", x: 1001 },
      { kind: "pointer", color: "url(file:///test)" },
      { kind: "label" },
      { kind: "label", text: 0 },
      { kind: "check", checked: "true" },
      { kind: "check", text: 0 },
      { fill: "transparent" },
      { href: "bad" },
      { stroke: 25 },
    ])
      expect(() => decodeScreenAssistantView({ ...view, marks: [{ ...arrow, ...patch }] })).toThrow();
  });

  it("only exposes bounded image data and valid display coordinates", () => {
    expect(decodeScreenAskLaunch(snapshot)).toBe(snapshot);
    for (const patch of [
      { image: { bgra: [], width: 0, height: 0 } },
      { image: { ...snapshot.image, bgra: new Uint8Array(2 * 3 * 4 - 1) } },
      { image: { ...snapshot.image, bgra: Array.from(snapshot.image.bgra) } },
      { image: { ...snapshot.image, width: 2.5 } },
      { image: { bgra: new Uint8Array(4), width: 4097, height: 2161 } },
      { draft: "a".repeat(100_001) },
      { draft: 1 },
      { workArea: { ...snapshot.workArea, x: -1 } },
      { workArea: { ...snapshot.workArea, height: 0 } },
      { cursor: { x: NaN, y: 0 } },
      { cursor: { x: 1, y: AGENT_DOCK_LIMITS.inputExtent + 1 } },
    ]) {
      expect(() => decodeScreenAskLaunch({ ...snapshot, ...patch })).toThrow();
    }
  });

  it("checks the permission result and each new image separately", () => {
    expect(decodeScreenSessionStarted(false)).toBe(false);
    expect(() => decodeScreenSessionStarted("true")).toThrow();
    expect(decodeScreenAskImage(snapshot.image)).toBe(snapshot.image);
    expect(() => decodeScreenAskImage({ ...snapshot.image, width: 3 })).toThrow();
    expect(() => decodeScreenAskImage({ ...snapshot.image, bgra: [] })).toThrow();
  });

  it("does not accept an invalid agent list or a selection outside that list", () => {
    for (const patch of [
      { agentId: "other" },
      { agents: [{ ...agent, avatarUrl: {} }] },
      { agents: [{ ...agent, mainChat: "yes" }] },
      { shortcut: "true" },
    ]) {
      expect(() => decodeScreenAskLaunch({ ...snapshot, workspace: { ...snapshot.workspace, ...patch } })).toThrow();
    }
  });

  it("keeps the subscription scoped to a server, an agent, and a message", () => {
    expect(decodeScreenChat(target)).toEqual(target);
    expect(() => decodeScreenChat(null)).toThrow();
    expect(decodeScreenAskTarget(target)).toEqual(target);
    expect(decodeScreenAskTarget(null)).toBeNull();
    for (const patch of [{ agentId: "" }, { serverId: undefined }, { messageId: 1 }]) {
      expect(() => decodeScreenAskTarget({ ...target, ...patch })).toThrow();
    }
    const replies = { ...target, messages: [], state: "idle", wait: "approval" };
    expect(decodeScreenAskReplies(replies)).toEqual(replies);
    const running = { deliveryId: "delivery", turnId: "turn" };
    expect(decodeScreenAskReplies({ ...replies, running }).running).toEqual(running);
    for (const invalid of [null, {}, { ...running, deliveryId: "" }, { ...running, turnId: 7 }])
      expect(() => decodeScreenAskReplies({ ...replies, running: invalid })).toThrow();
    for (const patch of [{ state: "other" }, { wait: "other" }, { messages: [null] }, { messageId: "" }]) {
      expect(() => decodeScreenAskReplies({ ...replies, ...patch })).toThrow();
    }
  });

  it("keeps the quick panel separate from the display snapshot", () => {
    const { serverId, serverName, glide } = snapshot.workspace;
    const launch = { mode: "quick", workspace: { serverId, serverName, glide } };
    expect(() => decodeScreenAskLaunch({ ...launch, workspace: snapshot.workspace })).toThrow();
    expect(decodeScreenAskLaunch(launch)).toEqual(launch);
    expect(decodeScreenAskModeChange(launch)).toEqual(launch);
    expect(decodeScreenAskModeChange({ mode: "closing", id: 2 })).toEqual({ mode: "closing", id: 2 });
    expect(() => decodeScreenAskModeChange(snapshot)).toThrow();
    expect(() => decodeScreenAskModeChange({ ...snapshot, mode: "quick" })).toThrow();
    for (const id of [-1, 0, 0.5, Infinity, "2", null])
      expect(() => decodeScreenAskModeChange({ mode: "closing", id })).toThrow();
    for (const held of [true, false])
      expect(decodeScreenAskModeChange({ mode: "talk", held, extra: 1 })).toEqual({ mode: "talk", held });
    for (const held of [undefined, null, 1, "true"])
      expect(() => decodeScreenAskModeChange({ mode: "talk", held })).toThrow();
    expect(decodeScreenAskLaunch({ ...launch, topInset: 33 })).toEqual({ ...launch, topInset: 33 });
    for (const topInset of [-1, 0.5, NaN, Infinity, "33", null])
      expect(() => decodeScreenAskLaunch({ ...launch, topInset })).toThrow();
    expect(() => decodeScreenAskLaunch({ ...snapshot, mode: "quick" })).toThrow();
    expect(() =>
      decodeScreenAskLaunch({ ...launch, workspace: { ...launch.workspace, modeShortcut: true } }),
    ).toThrow();
    expect(() => decodeScreenAskLaunch({ ...launch, mode: "anything" })).toThrow();
    expect(decodeScreenShortcuts({ askScreen: "on", screenMode: "taken" })).toEqual({
      askScreen: "on",
      screenMode: "taken",
    });
    expect(() => decodeScreenShortcuts({ askScreen: "on", screenMode: false })).toThrow();
    const { speakReplies: _omitted, ...legacyGlide } = glide;
    expect(decodeScreenAskLaunch({ ...launch, workspace: { serverId, serverName, glide: legacyGlide } })).toEqual({
      ...launch,
      workspace: { serverId, serverName, glide: legacyGlide },
    });
    expect(
      decodeScreenAskLaunch({
        ...launch,
        workspace: { serverId, serverName, glide: { ...glide, speakReplies: true } },
      }),
    ).toEqual({
      ...launch,
      workspace: { serverId, serverName, glide: { ...glide, speakReplies: true } },
    });
    for (const badGlide of [
      { ...glide, speakReplies: "yes" },
      { ...glide, speakReplies: undefined },
      { ...glide, extra: true },
      { ...legacyGlide, extra: true },
    ]) {
      expect(() =>
        decodeScreenAskLaunch({ ...launch, workspace: { serverId, serverName, glide: badGlide } }),
      ).toThrow();
    }
  });
});
