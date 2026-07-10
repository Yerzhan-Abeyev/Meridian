import { QueryClient } from "@tanstack/react-query";
import { ApiRequestError } from "../api/http.ts";

// One client for the app; tests build their own (retry: false) per test.
// Retry policy: never on 4xx (client faults won't heal), once otherwise.
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        retry: (failureCount, error) => {
          if (error instanceof ApiRequestError && error.status < 500) return false;
          return failureCount < 1;
        },
      },
      mutations: { retry: false },
    },
  });
}

export const queryClient = createQueryClient();
