import { billingCall } from "./billing-errors";
import { creditHostFence } from "./credit-server-wallets";
import { primaryD1 } from "./observed-d1";

export function creditHosts(main: D1Database, database = main, checkFence = false) {
  const separate = database !== main;
  return {
    database,
    separate,
    primary: separate || checkFence ? primaryD1(database) : database,
    fence: creditHostFence(separate, checkFence),
  } as const;
}

export type CreditHosts = ReturnType<typeof creditHosts>;

export function creditServerMember(hosts: CreditHosts, serverId: string, userId: string) {
  return billingCall(() =>
    hosts.primary
      .prepare(`SELECT 1 AS member FROM remote_memberships
        WHERE host_id = ?1 AND user_id = ?2 AND status = 'active'${hosts.fence}`)
      .bind(serverId, userId)
      .first<{ member: number }>(),
  );
}
