import { Effect } from "effect";
import { LocalMcpBridge } from "./local-mcp-bridge";
import { McpRelayAddresses } from "./mcp-relay-addresses";
import { OpenCodeToolListCleanup } from "./opencode-tool-list-cleanup";

const MOST_PARKED_ADDRESSES = 32;

export interface McpAddresses {
  readonly bridge: LocalMcpBridge;
  readonly relays: McpRelayAddresses;
}

export interface McpAddressLease {
  take(): McpAddresses;
  park(addresses: McpAddresses): Effect.Effect<void>;
}

export class OpenCodeHost {
  readonly toolLists = new OpenCodeToolListCleanup();
  #parked: Array<{ owner: string; addresses: McpAddresses }> = [];

  addressesOf(owner: string): McpAddressLease {
    return {
      take: () => {
        const index = this.#parked.findLastIndex((parked) => parked.owner === owner);
        const [parked] = index < 0 ? [] : this.#parked.splice(index, 1);
        return parked?.addresses ?? { bridge: new LocalMcpBridge(), relays: new McpRelayAddresses() };
      },
      park: (addresses) =>
        Effect.suspend(() => {
          addresses.bridge.park();
          addresses.relays.endSessions();
          this.#parked.push({ owner, addresses });
          return closeAddresses(this.#parked.splice(0, Math.max(0, this.#parked.length - MOST_PARKED_ADDRESSES)));
        }),
    };
  }

  readonly close = Effect.fn("OpenCodeHost.close")(function* (this: OpenCodeHost) {
    yield* this.toolLists.stop();
    yield* closeAddresses(this.#parked.splice(0));
  });
}

function closeAddresses(parked: ReadonlyArray<{ addresses: McpAddresses }>): Effect.Effect<void> {
  return Effect.forEach(
    parked,
    ({ addresses }) =>
      Effect.all([addresses.bridge.close().pipe(Effect.ignore), addresses.relays.close().pipe(Effect.ignore)], {
        concurrency: "unbounded",
        discard: true,
      }),
    { concurrency: "unbounded", discard: true },
  );
}
