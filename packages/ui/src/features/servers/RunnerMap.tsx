import { serverPlushHex } from "@openbot/brand/bloub-avatar";
import type { RunnerConnection, RunnerLook } from "@openbot/contracts/ipc";
import type { AppTextKey } from "@openbot/i18n";
import { For, Show } from "solid-js";
import { RunnerIcon } from "../../components/RunnerIcon";
import { useText } from "../../text";
import { ellipse, type Point, Thread } from "./ServerLinks";

export interface RunnerMapComputer {
  id: string;
  name: string;
  icon: NonNullable<RunnerLook["icon"]>;
  connection: RunnerConnection | null;
}

export interface RunnerMapProps {
  home: Omit<RunnerMapComputer, "connection">;
  computers: readonly RunnerMapComputer[];
  hovered: string | null;
}

interface MapLayout {
  height: number;
  node: number;
  home: Point;
  computers: Point[];
}

const MAP_WIDTH = 640;
const LARGE_NODES = 6;
const LABEL_PLACE = 0.5;
const LABEL_PLACE_BELOW = 0.64;

const CONNECTION_LABEL: Readonly<Record<RunnerConnection, AppTextKey>> = {
  ssh: "server.settings.sharingMapSsh",
  direct: "server.settings.sharingMapDirect",
  relay: "server.settings.sharingMapRelay",
};

function labelPoint(home: Point, computer: Point): Point {
  const place = computer.y > home.y + 1 ? LABEL_PLACE_BELOW : LABEL_PLACE;
  return { x: home.x + (computer.x - home.x) * place, y: home.y + (computer.y - home.y) * place };
}

function layoutFor(count: number): MapLayout {
  const middle = MAP_WIDTH / 2;
  if (count === 1)
    return { height: 200, node: 64, home: { x: MAP_WIDTH * 0.25, y: 84 }, computers: [{ x: MAP_WIDTH * 0.75, y: 84 }] };
  if (count === 2) {
    const y = 84;
    return { height: 200, node: 64, home: { x: middle, y }, computers: [90, MAP_WIDTH - 90].map((x) => ({ x, y })) };
  }
  const large = count <= LARGE_NODES;
  const notVertical = Math.PI / (count % 2 === 0 ? count : count * 2);
  const height = large ? 400 : 500;
  const home = { x: middle, y: height / 2 - 14 };
  return {
    height,
    node: large ? 52 : 38,
    home,
    computers: ellipse(home, large ? 255 : 265, large ? 145 : 190, count, notVertical),
  };
}

function MapNode(props: {
  computer: RunnerMapProps["home"];
  point: Point;
  layout: MapLayout;
  here: boolean;
  offline: boolean;
}) {
  const { t } = useText();
  return (
    <div
      class="server-links-node runner-map-node"
      data-density="ring"
      data-asleep={props.offline ? "" : undefined}
      title={props.computer.name}
      style={{
        left: `${(props.point.x / MAP_WIDTH) * 100}%`,
        top: `${(props.point.y / props.layout.height) * 100}%`,
        "--server-links-color": serverPlushHex(props.computer.id, null),
        "--server-links-node": `${props.layout.node}px`,
      }}
    >
      <span class="server-links-plush runner-map-face">
        <RunnerIcon icon={props.computer.icon} />
      </span>
      <span class="server-links-node-name runner-map-name">{props.computer.name}</span>
      <Show when={props.here}>
        <span class="server-links-node-here">{t("app.host.thisComputer")}</span>
      </Show>
    </div>
  );
}

export function RunnerMap(props: RunnerMapProps) {
  const { t } = useText();
  const layout = () => layoutFor(props.computers.length);
  const point = (index: number) => layout().computers[index] ?? layout().home;
  const node = ({ id, name }: RunnerMapProps["home"]) => ({ id, name, logoUrl: null, asleep: false });
  const label = (connection: RunnerConnection | null) =>
    t(connection === null ? "composer.runner.offline" : CONNECTION_LABEL[connection]);
  const lineState = (connection: RunnerConnection | null) => {
    if (connection === null) return "off";
    return connection === "relay" ? "waiting" : "linked";
  };
  return (
    <div class="settings-modal-card server-links-map-card" aria-hidden="true">
      <div class="server-links-map" style={{ "aspect-ratio": `${MAP_WIDTH} / ${layout().height}` }}>
        <svg
          class="server-links-lines"
          viewBox={`0 0 ${MAP_WIDTH} ${layout().height}`}
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <For each={props.computers} keyed={(computer) => computer.id}>
            {(computer, index) => (
              <Thread
                pair={{
                  a: node(props.home),
                  b: node(computer()),
                  from: layout().home,
                  to: point(index()),
                  key: `runner-${computer().id}`,
                }}
                state={lineState(computer().connection)}
                hovered={props.hovered === computer().id}
                center={layout().home}
                sparks={props.computers.length <= LARGE_NODES}
                bend={0}
              />
            )}
          </For>
        </svg>
        <For each={props.computers} keyed={(computer) => computer.id}>
          {(computer, index) => (
            <>
              <span
                class="runner-map-label"
                data-connection={computer().connection ?? "offline"}
                style={{
                  left: `${(labelPoint(layout().home, point(index())).x / MAP_WIDTH) * 100}%`,
                  top: `${(labelPoint(layout().home, point(index())).y / layout().height) * 100}%`,
                }}
              >
                {label(computer().connection)}
              </span>
              <MapNode
                computer={computer()}
                point={point(index())}
                layout={layout()}
                here={false}
                offline={computer().connection === null}
              />
            </>
          )}
        </For>
        <MapNode computer={props.home} point={layout().home} layout={layout()} here offline={false} />
      </div>
    </div>
  );
}
