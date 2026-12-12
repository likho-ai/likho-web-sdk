/** Cache helpers shared by the hooks; not part of the package's API. */
import type { QueryClient } from '@tanstack/react-query';

/** The lists and figures built from many recordings' insights: the insights pages and analytics. */
export function invalidateInsightSummaries(queries: QueryClient) {
  void queries.invalidateQueries({ queryKey: ['insights', 'list'] });
  void queries.invalidateQueries({ queryKey: ['analytics'] });
}

/** Drops every cached answer except who is signed in: what one person saw must not show to the next. */
export function removeAllButMe(queries: QueryClient) {
  queries.removeQueries({ predicate: (query) => query.queryKey[0] !== 'me' });
}
