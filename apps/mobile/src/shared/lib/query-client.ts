import { notifyManager, QueryClient } from "@tanstack/react-query";
import { notifyAfterMotion } from "./motion-hold";

notifyManager.setScheduler((flush) => {
  setTimeout(() => notifyAfterMotion(flush), 0);
});

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 2,
      staleTime: 30_000,
    },
    mutations: {
      retry: 0,
    },
  },
});
