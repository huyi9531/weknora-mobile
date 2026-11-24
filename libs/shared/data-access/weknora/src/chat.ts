import { fetch as expoFetch } from 'expo/fetch';
import { ensurePlatformAgentModels } from './agents';
import { getBaseUrl } from './config';
import { refreshAccessToken, WkApiError } from './http';
import { getAccessToken } from './secure-store';
import { stopSession } from './sessions';
import { createSseParser } from './sse/parser';
import { applyStreamEvent, initialStreamState, prepareForReplay, type StreamState } from './sse/reducer';
import type { WkStreamEvent } from './types';

const DEFAULT_AGENT_ID = 'builtin-smart-reasoning';
const TERMINAL_TYPES = new Set(['complete', 'stop', 'error']);

export interface StartChatStreamInput {
  sessionId: string;
  query: string;
  agentId?: string;
  agentEnabled?: boolean;
  knowledgeBaseIds?: Array<string>;
  signal?: AbortSignal;
  onState: (state: StreamState) => void;
}

export interface ChatStreamHandle {
  done: Promise<StreamState>;
  abort: () => void;
  stop: () => Promise<void>;
  getState: () => StreamState;
}

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const readError = async (response: Response): Promise<string> => {
  const text = await response.text();

  if (!text) {
    return response.statusText || '请求失败';
  }

  try {
    const body = JSON.parse(text) as { error?: { message?: string } | string; message?: string };

    if (typeof body.error === 'string') {
      return body.error;
    }

    return body.error?.message || body.message || text;
  } catch {
    return text;
  }
};

async function openStream(path: string, init: RequestInit, signal: AbortSignal, retry = true): Promise<Response> {
  const headers = new Headers(init.headers);
  const token = getAccessToken();

  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  headers.set('Accept', 'text/event-stream');

  const response = await expoFetch(`${getBaseUrl()}/api/v1${path}`, {
    ...init,
    headers,
    signal,
  });

  if (response.status === 401 && retry) {
    await refreshAccessToken();

    return openStream(path, init, signal, false);
  }

  if (!response.ok) {
    throw new WkApiError(response.status, await readError(response));
  }

  return response;
}

async function consume(response: Response, onEvent: (event: WkStreamEvent) => boolean): Promise<void> {
  const reader = response.body?.getReader();

  if (!reader) {
    throw new WkApiError(500, '服务端没有返回可读的 SSE 流');
  }

  const decoder = new TextDecoder();
  let stopped = false;

  const parser = createSseParser((frame) => {
    if (stopped) {
      return;
    }

    try {
      const event = JSON.parse(frame.data) as WkStreamEvent;

      if (onEvent(event)) {
        stopped = true;
      }
    } catch {
      // Ignore malformed frames; a heartbeat or a comment is not an error.
    }
  });

  try {
    while (!stopped) {
      const { done, value } = await reader.read();

      if (done) {
        break;
      }

      parser.push(decoder.decode(value, { stream: true }));
    }

    if (!stopped) {
      parser.push(decoder.decode());
      parser.flush();
    }
  } finally {
    if (stopped) {
      await reader.cancel().catch(() => undefined);
    }
  }
}

/**
 * POST SSE for /agent-chat or /knowledge-chat, with one continue-stream
 * attempt when the connection drops after the assistant message exists.
 *
 * The first stream is a POST because it carries the query; continue-stream is
 * a GET that replays from offset 0, so a failed reconnect clears the partial
 * local answer before applying events.
 */
export function startChatStream({
  sessionId,
  query,
  agentId = DEFAULT_AGENT_ID,
  agentEnabled = true,
  knowledgeBaseIds,
  signal,
  onState,
}: StartChatStreamInput): ChatStreamHandle {
  const controller = new AbortController();
  let state = initialStreamState;
  let stopRequested = false;

  if (signal) {
    if (signal.aborted) {
      stopRequested = true;
      controller.abort();
    } else {
      signal.addEventListener(
        'abort',
        () => {
          stopRequested = true;
          controller.abort();
        },
        { once: true },
      );
    }
  }

  const emit = (next: StreamState): void => {
    state = next;
    onState(next);
  };

  const apply = (event: WkStreamEvent): boolean => {
    const next = applyStreamEvent(state, event);
    emit(next);

    return TERMINAL_TYPES.has(event.response_type);
  };

  const done = (async (): Promise<StreamState> => {
    let replayAttempted = false;

    const replay = async (): Promise<void> => {
      replayAttempted = true;
      await delay(700);
      emit(prepareForReplay(state));

      const response = await openStream(
        `/sessions/continue-stream/${sessionId}?message_id=${encodeURIComponent(state.assistantMessageId ?? '')}`,
        { method: 'GET' },
        controller.signal,
      );

      await consume(response, apply);
    };

    const fail = (error: unknown): void => {
      if (stopRequested || state.status === 'error') {
        return;
      }

      emit({
        ...state,
        status: 'error',
        error: error instanceof Error ? error.message : '连接中断',
      });
    };

    try {
      if (agentEnabled) {
        // The platform owns the models; bind every user-selectable built-in
        // agent automatically instead of making a new tenant configure them.
        await ensurePlatformAgentModels();
      }

      const path = agentEnabled ? `/agent-chat/${sessionId}` : `/knowledge-chat/${sessionId}`;
      const body = {
        query,
        ...(agentEnabled ? { agent_enabled: true, agent_id: agentId } : {}),
        ...(knowledgeBaseIds?.length ? { knowledge_base_ids: knowledgeBaseIds } : {}),
        disable_title: true,
      };

      const response = await openStream(
        path,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        },
        controller.signal,
      );

      await consume(response, apply);

      if (!stopRequested && state.status === 'streaming' && state.assistantMessageId) {
        await replay();
      }
    } catch (error) {
      // A dropped connection after agent_query can be resumed; the replay
      // clears the partial answer first because continue-stream starts at 0.
      if (!stopRequested && !replayAttempted && state.assistantMessageId) {
        try {
          await replay();
        } catch (replayError) {
          fail(replayError);
        }
      } else {
        fail(error);
      }
    }

    return state;
  })();

  return {
    done,
    getState: () => state,
    abort: () => {
      stopRequested = true;
      controller.abort();
    },
    stop: async () => {
      if (state.status === 'complete' || state.status === 'error') {
        return;
      }

      stopRequested = true;
      controller.abort();
      emit({ ...state, status: 'stopped', terminalType: 'stop' });

      if (state.assistantMessageId) {
        try {
          await stopSession(sessionId, state.assistantMessageId);
        } catch {
          // Aborting the HTTP stream is best-effort; the stop endpoint is the
          // server-side guarantee, but a failed call must not crash the UI.
        }
      }
    },
  };
}
