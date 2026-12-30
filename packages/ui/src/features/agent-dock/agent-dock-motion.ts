import { LIQUID_PAD, type SpringConfig } from "../../liquid";

export const SEAT = 44;
const SEAT_GAP = 10;
export const DOCK_PAD = 10;
export const DOCK_WIDTH = SEAT + DOCK_PAD * 2;
export const PANEL_GAP = 18;
export const PANEL_WIDTH = 380;
export const PANEL_HEIGHT = 560;
export const PANEL_RADIUS = 24;
export const STAGE_WIDTH = PANEL_WIDTH + PANEL_GAP + DOCK_WIDTH;
export const DOCK_LEFT = STAGE_WIDTH - DOCK_WIDTH;
export const SEAT_CENTER_X = DOCK_LEFT + DOCK_WIDTH / 2;
const SHOULDER = 28;
const LEG_WIDTH = DOCK_WIDTH - SHOULDER;
const LEG_HEIGHT = 40;
const CORNER_EASE = 0.7;
const HANDLE_GAP = 11;
export const HANDLE_STROKE = 4;

export const LIQUID_WIDTH = STAGE_WIDTH + LIQUID_PAD + 60;
export const LIQUID_HEIGHT = PANEL_HEIGHT + LIQUID_PAD * 2;

export const SEAT_PITCH = SEAT + SEAT_GAP;
const MAX_SEAT_VIEW = 8 * SEAT_PITCH + SEAT / 2;
export const SEAT_VIEW_INSET = 4;

export function seatsHeight(seats: number): number {
  return seats * SEAT_PITCH;
}

export function seatView(seats: number): number {
  return Math.min(seatsHeight(seats), MAX_SEAT_VIEW);
}

export function dockHeight(seats: number): number {
  return DOCK_PAD * 2 + seatView(seats) + SEAT;
}

export function seatViewTop(height: number): number {
  return (PANEL_HEIGHT - height) / 2 + DOCK_PAD - SEAT_VIEW_INSET;
}

export function seatCenterY(index: number, seats: number): number {
  return seatViewTop(dockHeight(seats)) + SEAT_VIEW_INSET + index * SEAT_PITCH + SEAT / 2;
}

export function addCenterY(seats: number): number {
  return seatViewTop(dockHeight(seats)) + SEAT_VIEW_INSET + seatView(seats) + SEAT / 2;
}

export function dockBand(height: number, stretch: number) {
  const top = LIQUID_PAD + (PANEL_HEIGHT - height) / 2;
  return { top: top - Math.max(0, stretch), bottom: top + height + Math.max(0, -stretch) };
}

interface Point {
  x: number;
  y: number;
}

function easedCorner(from: Point, corner: Point, to: Point) {
  const toward = (start: Point) =>
    `${start.x + (corner.x - start.x) * CORNER_EASE} ${start.y + (corner.y - start.y) * CORNER_EASE}`;
  return `C ${toward(from)} ${toward(to)} ${to.x} ${to.y}`;
}

const SCREEN_EDGE = LIQUID_PAD + STAGE_WIDTH;
const LEG_START = SCREEN_EDGE - LEG_WIDTH;

export const LIQUID_BLEED = 1;

export function dockPath(height: number, stretch: number, inset = 0) {
  const { top, bottom } = dockBand(height, stretch);
  const side = LIQUID_PAD + DOCK_LEFT + inset;
  const topTip = { x: SCREEN_EDGE, y: top - LEG_HEIGHT };
  const topBend = { x: LEG_START, y: top };
  const topSide = { x: side, y: top + SHOULDER };
  const bottomSide = { x: side, y: bottom - SHOULDER };
  const bottomBend = { x: LEG_START, y: bottom };
  const bottomTip = { x: SCREEN_EDGE, y: bottom + LEG_HEIGHT };
  return [
    `M ${LIQUID_WIDTH} ${topTip.y}`,
    `L ${topTip.x} ${topTip.y}`,
    easedCorner(topTip, { x: SCREEN_EDGE, y: top }, topBend),
    easedCorner(topBend, { x: side, y: top }, topSide),
    `L ${bottomSide.x} ${bottomSide.y}`,
    easedCorner(bottomSide, { x: side, y: bottom }, bottomBend),
    easedCorner(bottomBend, { x: SCREEN_EDGE, y: bottom }, bottomTip),
    `L ${LIQUID_WIDTH} ${bottomTip.y}`,
    "Z",
  ].join(" ");
}

export function dockHandlePath(height: number, stretch: number) {
  const { bottom } = dockBand(height, stretch);
  const start = { x: LEG_START, y: bottom + HANDLE_GAP };
  const end = { x: SCREEN_EDGE - HANDLE_GAP, y: bottom + LEG_HEIGHT };
  return `M ${start.x} ${start.y} ${easedCorner(start, { x: end.x, y: start.y }, end)}`;
}

const NECK_HALF_HEIGHT = 30;

function neckCenterInBand(centerY: number, size: number, height: number, stretch: number) {
  const { top, bottom } = dockBand(height, stretch);
  const midline = (bottom + top) / 2 - LIQUID_PAD;
  const travel = Math.max(0, (bottom - top) / 2 - size * NECK_HALF_HEIGHT);
  const displacement = centerY - midline;
  if (Math.abs(displacement) <= travel) return centerY;
  return midline + Math.sign(displacement) * travel;
}

export function dockConnector(centerY: number, requested: number, available: number, height: number, stretch: number) {
  const scale = Math.min(requested, available);
  if (scale <= 0) return "";
  return neckPath(neckCenterInBand(centerY, scale, height, stretch), scale);
}

function neckPath(centerY: number, size: number) {
  const y = LIQUID_PAD + centerY;
  const panel = LIQUID_PAD + DOCK_LEFT - PANEL_GAP;
  const dock = LIQUID_PAD + DOCK_LEFT;
  const middle = (panel + dock) / 2;
  const waist = 10 * size;
  const reach = size * NECK_HALF_HEIGHT;
  const bend = PANEL_GAP * 0.3;
  const half = (sign: 1 | -1) => {
    const edge = y + sign * reach;
    const narrow = y + sign * waist;
    const pull = y + sign * (waist + (reach - waist) * 0.35);
    return { edge, narrow, pull };
  };
  const t = half(-1);
  const b = half(1);
  return [
    `M ${panel - 12} ${t.edge}`,
    `L ${panel} ${t.edge}`,
    `C ${panel} ${t.pull} ${middle - bend} ${t.narrow} ${middle} ${t.narrow}`,
    `C ${middle + bend} ${t.narrow} ${dock} ${t.pull} ${dock} ${t.edge}`,
    `L ${dock + 12} ${t.edge}`,
    `L ${dock + 12} ${b.edge}`,
    `L ${dock} ${b.edge}`,
    `C ${dock} ${b.pull} ${middle + bend} ${b.narrow} ${middle} ${b.narrow}`,
    `C ${middle - bend} ${b.narrow} ${panel} ${b.pull} ${panel} ${b.edge}`,
    `L ${panel - 12} ${b.edge}`,
    "Z",
  ].join(" ");
}

export const STRETCH_FOLLOW: SpringConfig = { stiffness: 300, damping: 30 };
export const TUCK: SpringConfig = { stiffness: 260, damping: 22 };
export const MAX_STRETCH = 14;
export const STRETCH_PER_SPEED = 9;
export const TUCK_DISTANCE = 96;
