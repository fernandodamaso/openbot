export function onServerReconnect(serverId: string, reconnected: () => void): () => void {
  let online = true;
  return window.openbot.servers.onEvent((servers) => {
    const now = servers.some((server) => server.id === serverId && server.state === "online");
    if (now && !online) reconnected();
    online = now;
  });
}
