// Standalone replacement for `@hatch/space-sdk/client`.
//
// Provides the same RPC client (`createActionClient`), the shared React Query
// client (`spaceQueryClient`) and the base64 helpers the canvas uses. The
// network layer lives in `./backend.ts` and defaults to `./actions`, so the
// bundle runs unchanged inside a Muse space and can be pointed at a standalone
// / traffic-pool backend through localStorage.

import { QueryClient } from "@tanstack/react-query";
import type { z } from "zod";
import { invokeAction } from "./backend";

type RequestSchema<A> = A extends { request: infer R extends z.ZodTypeAny }
  ? R
  : z.ZodTypeAny;
type ResponseSchema<A> = A extends { response: infer R extends z.ZodTypeAny }
  ? R
  : z.ZodTypeAny;

export type ActionClient<A> = {
  [K in keyof A]: (
    args: z.input<RequestSchema<A[K]>>,
  ) => Promise<z.output<ResponseSchema<A[K]>>>;
};

// Returns a proxy where `api.<actionName>(args)` POSTs `{ action, args }` to
// the configured action endpoint and resolves with the typed response.
export function createActionClient<A>(_options?: {
  endpoint?: string;
}): ActionClient<A> {
  return new Proxy({} as ActionClient<A>, {
    get(_target, prop) {
      if (typeof prop !== "string") return undefined;
      if (prop === "then" || prop === "toJSON" || prop === "toString") {
        return undefined;
      }
      return (args: unknown) => invokeAction<unknown>(prop, args);
    },
  });
}

export type ApiRequest<C, K extends keyof C> = C[K] extends (
  args: infer A,
) => unknown
  ? A
  : never;

export type ApiResponse<C, K extends keyof C> = C[K] extends (
  ...args: any[]
) => Promise<infer R>
  ? R
  : never;

// One shared QueryClient for the whole app (the SDK exported the same).
export const spaceQueryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

export function bytesToBase64(bytes: Uint8Array): string {
  const decoder = new TextDecoder("latin1");
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += decoder.decode(bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export async function fileToBase64(
  file: Blob,
): Promise<{ dataBase64: string; mimeType: string }> {
  const buffer = await file.arrayBuffer();
  return {
    dataBase64: bytesToBase64(new Uint8Array(buffer)),
    mimeType: file.type || "application/octet-stream",
  };
}

export {
  API_BASE_STORAGE_KEY,
  API_TOKEN_STORAGE_KEY,
  ActionError,
  DEFAULT_ACTION_ENDPOINT,
  getActionEndpoint,
  getConfiguredBackendBase,
  getMuseConnectionMode,
  getStoredApiBase,
  getStoredApiToken,
  hasConfiguredApiKey,
  isLocalStandaloneMode,
  isMuseDirectMode,
  isMuseDirectReady,
  isMuseSpaceMode,
  isStandaloneBuild,
  localOfflineMessage,
  resolveActionEndpoint,
  setStoredApiBase,
  setStoredApiToken,
  type MuseConnectionMode,
} from "./backend";
