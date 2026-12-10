import { QueryClient, useQueryClient } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { LikhoClient, LikhoError, uploadFile, type ErrorCode } from '../src/client.js';
import { useLogin, useMe } from '../src/hooks/account.js';
import { useRefreshImports } from '../src/hooks/imports.js';
import { useAnalyseRecording } from '../src/hooks/insights.js';
import { useRecordingLive, useWorkspaceLive } from '../src/hooks/live.js';
import { useDeleteRecording, useUploader } from '../src/hooks/recordings.js';
import { useAcceptInvitation } from '../src/hooks/users.js';
import { LikhoProvider } from '../src/provider.js';

type Answer = (variables: Record<string, unknown>) => unknown;

/** A fetch that answers each operation by name; `null` means "not signed in". */
function fakeFetch(answers: Record<string, Answer>) {
  return (async (_url: string, init: RequestInit) => {
    const { query, variables } = JSON.parse(init.body as string) as {
      query: string;
      variables: Record<string, unknown>;
    };
    const name = /(?:query|mutation) (\w+)/.exec(query)![1]!;
    const data = answers[name]?.(variables);
    if (data === null || data === undefined)
      return new Response(
        JSON.stringify({ errors: [{ message: 'Sign in first.', extensions: { code: 'unauthenticated' } }] }),
      );
    return new Response(JSON.stringify({ data }));
  }) as unknown as typeof fetch;
}

const fakeApi = (answers: Record<string, Answer>) =>
  new LikhoClient({ baseUrl: 'http://x', fetch: fakeFetch(answers) });

const setup = (client: LikhoClient) => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <LikhoProvider client={client} queryClient={queryClient}>
      {children}
    </LikhoProvider>
  );
  return { queryClient, wrapper };
};

const person = {
  id: 'usr_1',
  email: 'a@b.c',
  name: 'A',
  role: 'admin',
  workspace: { id: 'wsp_1', name: 'W' },
};

/** Seeds a query with data, so that it can be seen removed or marked stale. */
const seed = (queryClient: QueryClient, ...keys: unknown[][]) =>
  keys.forEach((key) => queryClient.setQueryData(key, { seeded: true }));
const invalidated = (queryClient: QueryClient, key: unknown[]) =>
  queryClient.getQueryState(key)?.isInvalidated ?? false;

class FakeSource {
  static made: FakeSource[] = [];
  listeners: Record<string, (e: Event) => void> = {};
  onopen: null | (() => void) = null;
  onerror: null | (() => void) = null;
  closed = false;
  constructor(readonly url: string) {
    FakeSource.made.push(this);
  }
  addEventListener(type: string, listener: (e: Event) => void) {
    this.listeners[type] = listener;
  }
  close() {
    this.closed = true;
  }
}

describe('live streams', () => {
  beforeEach(() => {
    FakeSource.made = [];
    vi.stubGlobal('EventSource', FakeSource);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('useRefreshImports keeps its identity across renders', () => {
    const { wrapper } = setup(fakeApi({}));
    const { result, rerender } = renderHook(() => useRefreshImports(), { wrapper });
    const first = result.current;
    rerender();
    expect(result.current).toBe(first);
  });

  it('useWorkspaceLive opens one stream across renders, and a pending refresh still runs', async () => {
    vi.useFakeTimers();
    const { queryClient, wrapper } = setup(fakeApi({}));
    seed(queryClient, ['recordings', 'one', 'rec_1']);
    const { rerender, unmount } = renderHook(() => useWorkspaceLive(), { wrapper });
    expect(FakeSource.made).toHaveLength(1);
    act(() =>
      FakeSource.made[0]!.listeners.job!(
        new MessageEvent('job', { data: JSON.stringify({ jobId: 'job_1', recordingId: 'rec_1' }) }),
      ),
    );
    rerender();
    rerender();
    expect(FakeSource.made).toHaveLength(1);
    expect(FakeSource.made[0]!.closed).toBe(false);
    await act(() => vi.advanceTimersByTimeAsync(600));
    expect(invalidated(queryClient, ['recordings', 'one', 'rec_1'])).toBe(true);
    unmount();
    expect(FakeSource.made[0]!.closed).toBe(true);
  });

  it('an "insights done" event refreshes the insights lists and analytics too', () => {
    const { queryClient, wrapper } = setup(fakeApi({}));
    seed(queryClient, ['insights', 'rec_1'], ['insights', 'list', {}, 50, ''], ['analytics', 'overview']);
    renderHook(() => useRecordingLive('rec_1'), { wrapper });
    act(() =>
      FakeSource.made[0]!.listeners.insights!(
        new MessageEvent('insights', {
          data: JSON.stringify({ recordingId: 'rec_1', transcriptId: 'trn_1', status: 'done' }),
        }),
      ),
    );
    expect(invalidated(queryClient, ['insights', 'rec_1'])).toBe(true);
    expect(invalidated(queryClient, ['insights', 'list', {}, 50, ''])).toBe(true);
    expect(invalidated(queryClient, ['analytics', 'overview'])).toBe(true);
  });
});

describe('the cache and who is signed in', () => {
  it('on unauthenticated, the provider forgets the person and their data before calling the app', async () => {
    const seen: unknown[] = [];
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(['me'], person);
    seed(queryClient, ['transcripts', 'trn_1']);
    const wrapper = ({ children }: { children: ReactNode }) => (
      <LikhoProvider
        baseUrl="http://x"
        fetch={fakeFetch({ DeleteRecording: () => null })}
        queryClient={queryClient}
        onUnauthenticated={() => seen.push(queryClient.getQueryData(['me']))}
      >
        {children}
      </LikhoProvider>
    );
    const { result } = renderHook(() => useDeleteRecording(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({ id: 'rec_1' }).catch(() => undefined);
    });
    expect(seen).toEqual([null]);
    expect(queryClient.getQueryData(['me'])).toBeNull();
    expect(queryClient.getQueryData(['transcripts', 'trn_1'])).toBeUndefined();
  });

  it('signing in or accepting an invitation drops what the last person saw', async () => {
    const client = fakeApi({
      Me: () => null,
      Login: () => ({ login: person }),
      AcceptInvitation: () => ({ acceptInvitation: { ...person, id: 'usr_2' } }),
    });
    const { queryClient, wrapper } = setup(client);
    const me = renderHook(() => useMe(), { wrapper });
    await waitFor(() => expect(me.result.current.isSuccess).toBe(true));

    seed(queryClient, ['transcripts', 'trn_1']);
    const login = renderHook(() => useLogin(), { wrapper });
    await act(() => login.result.current.mutateAsync({ email: 'a@b.c', password: 'pw' }));
    expect(queryClient.getQueryData(['transcripts', 'trn_1'])).toBeUndefined();
    expect(queryClient.getQueryData(['me'])).toMatchObject({ id: 'usr_1' });

    seed(queryClient, ['recordings', 'list']);
    const accept = renderHook(() => useAcceptInvitation(), { wrapper });
    await act(() => accept.result.current.mutateAsync({ token: 't', name: 'B', password: 'pw-pw-pw-1' }));
    expect(queryClient.getQueryData(['recordings', 'list'])).toBeUndefined();
    expect(queryClient.getQueryData(['me'])).toMatchObject({ id: 'usr_2' });
  });

  it('the default retry tries again only what may pass', () => {
    const wrapper = ({ children }: { children: ReactNode }) => (
      <LikhoProvider baseUrl="http://x">{children}</LikhoProvider>
    );
    const { result } = renderHook(() => useQueryClient(), { wrapper });
    const retry = result.current.getDefaultOptions().queries!.retry as (n: number, e: unknown) => boolean;
    const again = (code: ErrorCode) => retry(0, new LikhoError(code, 'x'));
    expect((['network', 'service_unavailable', 'error'] as ErrorCode[]).map(again)).toEqual([
      true,
      true,
      true,
    ]);
    expect(
      (['unauthenticated', 'forbidden', 'not_found', 'invalid', 'conflict'] as ErrorCode[]).map(again),
    ).toEqual([false, false, false, false, false]);
    expect(retry(0, new Error('boom'))).toBe(true);
    expect(retry(2, new LikhoError('network', 'x'))).toBe(false);
  });
});

describe('insights summaries', () => {
  it('analysing and deleting refresh the insights lists and analytics', async () => {
    const insights = { id: 'ins_1', recordingId: 'rec_1' };
    const client = fakeApi({
      AnalyseRecording: () => ({ analyseRecording: insights }),
      DeleteRecording: () => ({ deleteRecording: true }),
    });
    const { queryClient, wrapper } = setup(client);
    const keys = [
      ['insights', 'list', {}, 50, ''],
      ['analytics', 'overview', 'a', 'b', {}],
      ['insights', 'rec_1'],
    ];

    seed(queryClient, ...keys.slice(0, 2));
    const analyse = renderHook(() => useAnalyseRecording(), { wrapper });
    await act(() => analyse.result.current.mutateAsync({ id: 'rec_1' }));
    expect(keys.slice(0, 2).map((key) => invalidated(queryClient, key))).toEqual([true, true]);
    expect(queryClient.getQueryData(['insights', 'rec_1'])).toEqual(insights);

    seed(queryClient, ...keys);
    const remove = renderHook(() => useDeleteRecording(), { wrapper });
    await act(() => remove.result.current.mutateAsync({ id: 'rec_1' }));
    expect(keys.map((key) => invalidated(queryClient, key))).toEqual([true, true, true]);
  });
});

describe('uploads', () => {
  afterEach(() => vi.unstubAllGlobals());

  class FakeXhr {
    static sent = 0;
    static last: FakeXhr | null = null;
    upload = { onprogress: null as null | ((e: ProgressEvent) => void) };
    onload: null | (() => void) = null;
    onerror: null | (() => void) = null;
    onabort: null | (() => void) = null;
    status = 201;
    responseText = JSON.stringify({ media_id: 'med_1', sha256: 'abc', size_bytes: 3 });
    aborted = 0;
    constructor() {
      FakeXhr.last = this;
    }
    open() {}
    setRequestHeader() {}
    send() {
      FakeXhr.sent += 1;
    }
    abort() {
      this.aborted += 1;
      this.onabort?.();
    }
  }

  it('uploadFile sends nothing when already cancelled, and aborts once when cancelled later', async () => {
    FakeXhr.sent = 0;
    vi.stubGlobal('XMLHttpRequest', FakeXhr);
    const before = new AbortController();
    before.abort();
    await expect(uploadFile('http://media/u', new Blob(['a']), { signal: before.signal })).rejects.toThrow(
      'cancelled',
    );
    expect(FakeXhr.sent).toBe(0);

    const later = new AbortController();
    const listen = vi.spyOn(later.signal, 'addEventListener');
    const sending = uploadFile('http://media/u', new Blob(['a']), { signal: later.signal });
    const settled = expect(sending).rejects.toThrow('cancelled');
    expect(FakeXhr.sent).toBe(1);
    expect(listen).toHaveBeenCalledWith('abort', expect.any(Function), { once: true });
    later.abort();
    await settled;
    expect(FakeXhr.last!.aborted).toBe(1);
  });

  it('useUploader calls the latest onUploaded, not the one from when the file was added', async () => {
    FakeXhr.sent = 0;
    vi.stubGlobal('XMLHttpRequest', FakeXhr);
    const client = fakeApi({
      RequestUpload: () => ({
        requestUpload: {
          uploadUrl: 'http://media/u',
          expiresAt: null,
          recording: { id: 'rec_1', originalName: 'a.mp3' },
          duplicateOf: null,
        },
      }),
    });
    const { wrapper } = setup(client);
    const calls: string[] = [];
    const { result, rerender } = renderHook(
      ({ tag }: { tag: string }) => useUploader({ onUploaded: (id) => calls.push(`${tag}:${id}`) }),
      { wrapper, initialProps: { tag: 'old' } },
    );
    act(() => result.current.add([new File(['abc'], 'a.mp3')]));
    await waitFor(() => expect(FakeXhr.sent).toBe(1));
    rerender({ tag: 'new' });
    act(() => FakeXhr.last!.onload!());
    await waitFor(() => expect(result.current.items[0]?.state).toBe('done'));
    expect(calls).toEqual(['new:rec_1']);
  });
});
