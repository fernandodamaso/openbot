import {
  isDeleteSharedTableInput,
  isReadSharedTableInput,
  isSharedTable,
  isSharedTablePage,
  type SharedTable,
} from "@openbot/contracts/ipc";
import { guardedDecoder, guardedListDecoder } from "@openbot/contracts/ipc-decoding";
import {
  SHARED_TABLE_ROWS_CAPABILITY,
  SHARED_TABLE_ROWS_ROUTE,
} from "@openbot/contracts/team-protocol/shared-table-rows-v1";
import { SHARED_TABLES_CAPABILITY, SHARED_TABLES_ROUTES } from "@openbot/contracts/team-protocol/shared-tables-v1";
import { sourceText } from "@openbot/i18n/source";
import type { AgentService } from "../../backend/agent-service";
import { runCauseEffect } from "../../backend/effect-boundary";
import { acceptEmpty } from "../remote-host-decoding";
import type { RemoteServerManager } from "../remote-server-manager";
import { capabilityPost } from "./capability-post";
import type { IpcGroupHandlers } from "./define-ipc-group";
import { scopedHandler, scopedQueryHandler } from "./scoped-handler";

const parseDeleteSharedTable = guardedDecoder(isDeleteSharedTableInput, "table deletion request");
const parseReadSharedTable = guardedDecoder(isReadSharedTableInput, "table read request");
const decodeRemoteTablePage = guardedDecoder(isSharedTablePage, "remote shared table page");
const decodeRemoteTables = guardedListDecoder(isSharedTable, "remote shared tables");

interface SharedTableIpcDependencies {
  service: AgentService;
  remoteServers: Pick<RemoteServerManager, "request" | "supportsCapability">;
}

export function sharedTableIpcHandlers({
  service,
  remoteServers,
}: SharedTableIpcDependencies): Pick<IpcGroupHandlers, "sharedTables"> {
  const postRows = capabilityPost(
    remoteServers,
    SHARED_TABLE_ROWS_CAPABILITY,
    sourceText("error.team.sharedDataUnsupported"),
  );
  const postTables = capabilityPost(
    remoteServers,
    SHARED_TABLES_CAPABILITY,
    sourceText("error.backend.sharedDataLocalOnly"),
  );
  return {
    sharedTables: {
      listTables: scopedQueryHandler({
        local: () => runCauseEffect(service.listTables()),
        remote: (serverId): Promise<SharedTable[]> | SharedTable[] =>
          remoteServers.supportsCapability(serverId, SHARED_TABLES_CAPABILITY)
            ? runCauseEffect(
                remoteServers.request(serverId, SHARED_TABLES_ROUTES.list, decodeRemoteTables, {
                  method: "POST",
                  body: {},
                }),
              )
            : [],
      }),
      readTable: scopedHandler(parseReadSharedTable, {
        local: (input) => runCauseEffect(service.readTable(input)),
        remote: (input, serverId) => postRows(serverId, SHARED_TABLE_ROWS_ROUTE, decodeRemoteTablePage, input),
      }),
      deleteTable: scopedHandler(parseDeleteSharedTable, {
        local: (input) => runCauseEffect(service.deleteTable(input)),
        remote: (input, serverId) => postTables(serverId, SHARED_TABLES_ROUTES.delete, acceptEmpty, input),
      }),
    },
  };
}
