import { onCleanup } from "solid-js";
import { createMockOpenBot, type MockOpenBotOptions } from "../src/preview/mock-openbot";

export function useMockOpenBot(options: MockOpenBotOptions = {}) {
  const previousApi = window.openbot;
  const mock = createMockOpenBot(options);
  window.openbot = mock.api;
  onCleanup(() => {
    mock.dispose();
    if (window.openbot === mock.api) window.openbot = previousApi;
  });
  return mock;
}
