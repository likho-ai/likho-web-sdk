import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createContext, useContext, useEffect, useMemo, useRef, type ReactNode } from 'react';
import { LikhoClient, type ClientOptions, type ErrorCode } from './client.js';
import { removeAllButMe } from './hooks/cache.js';

const ClientContext = createContext<LikhoClient | null>(null);

export interface LikhoProviderProps extends ClientOptions {
  /** A client to use instead of making one (tests). */
  client?: LikhoClient;
  /** A query client to use instead of making one. */
  queryClient?: QueryClient;
  children: ReactNode;
}

/** Errors that may pass if the request is made again; the others will give the same answer. */
const TRANSIENT: (ErrorCode | undefined)[] = ['network', 'service_unavailable', 'error', undefined];

/** Puts the API client and the query cache at the top of the app. */
export function LikhoProvider({ client, queryClient, children, ...options }: LikhoProviderProps) {
  const queries = useMemo(
    () =>
      queryClient ??
      new QueryClient({
        defaultOptions: {
          queries: {
            retry: (count, error) => count < 2 && TRANSIENT.includes((error as { code?: ErrorCode }).code),
            staleTime: 5_000,
            refetchOnWindowFocus: false,
          },
        },
      }),
    [queryClient],
  );
  // The app's handler is read when it is needed, so a new one does not make a new client.
  const onUnauthenticated = useRef(options.onUnauthenticated);
  useEffect(() => {
    onUnauthenticated.current = options.onUnauthenticated;
  });
  const likho = useMemo(
    () =>
      client ??
      new LikhoClient({
        ...options,
        // Nobody is signed in any more: forget who was, and what they saw, before the app reacts
        // (its sign-in page reads `useMe`, which would otherwise still hold the person).
        onUnauthenticated: () => {
          queries.setQueryData(['me'], null);
          removeAllButMe(queries);
          onUnauthenticated.current?.();
        },
      }),
    [client, queries, options.baseUrl, options.fetch, options.token],
  );
  return (
    <ClientContext.Provider value={likho}>
      <QueryClientProvider client={queries}>{children}</QueryClientProvider>
    </ClientContext.Provider>
  );
}

/** The API client of the nearest LikhoProvider. */
export function useLikho(): LikhoClient {
  const client = useContext(ClientContext);
  if (!client) throw new Error('useLikho needs a <LikhoProvider> above it');
  return client;
}
