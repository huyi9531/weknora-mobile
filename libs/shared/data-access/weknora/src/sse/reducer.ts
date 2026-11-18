import { referencesFromToolResult } from '../references';
import type { WkCollaborationTask, WkReference, WkStreamEvent } from '../types';

export type StreamStatus = 'idle' | 'streaming' | 'complete' | 'stopped' | 'error';

export interface StreamState {
  status: StreamStatus;
  sessionId: string | null;
  assistantMessageId: string | null;
  userMessageId: string | null;
  answer: string;
  segments: Record<string, string>;
  thinking: string;
  thinkingSegments: Record<string, string>;
  progress: string;
  references: Array<WkReference>;
  collaborationTasks: Array<WkCollaborationTask>;
  collaborationRevision: number;
  collaborationGroupId: string | null;
  title: string;
  error: string | null;
  terminalType: string | null;
}

export const initialStreamState: StreamState = {
  status: 'idle',
  sessionId: null,
  assistantMessageId: null,
  userMessageId: null,
  answer: '',
  segments: {},
  thinking: '',
  thinkingSegments: {},
  progress: '',
  references: [],
  collaborationTasks: [],
  collaborationRevision: 0,
  collaborationGroupId: null,
  title: '',
  error: null,
  terminalType: null,
};

const joinSegments = (segments: Record<string, string>): string => Object.values(segments).join('');

const mergeReferences = (current: Array<WkReference>, incoming?: Array<WkReference>): Array<WkReference> => {
  if (!incoming?.length) {
    return current;
  }

  const byId = new Map(current.map((reference) => [reference.id, reference]));

  for (const reference of incoming) {
    byId.set(reference.id, reference);
  }

  return [...byId.values()];
};

const segmentKey = (event: WkStreamEvent): string => event.data?.event_id || event.id || 'default';

/**
 * Pure SSE state machine shared by the live stream and replay path.
 *
 * WeKnora can replace a single answer segment (`replace`) and can retract
 * progress text by sending the same event_id again; both are handled here so
 * the UI never has to understand transport details.
 */
export function applyStreamEvent(state: StreamState, event: WkStreamEvent): StreamState {
  const type = event.response_type;

  if (state.status === 'error' && type !== 'error') {
    return state;
  }

  switch (type) {
    case 'agent_query': {
      return {
        ...state,
        status: state.status === 'idle' ? 'streaming' : state.status,
        sessionId: event.session_id || (event.data?.session_id as string) || state.sessionId,
        assistantMessageId:
          event.assistant_message_id ||
          (event.data?.assistant_message_id as string | undefined) ||
          state.assistantMessageId,
        userMessageId: (event.data?.user_message_id as string | undefined) || state.userMessageId,
      };
    }

    case 'answer': {
      const key = segmentKey(event);
      const content = event.content ?? '';
      const segments = {
        ...state.segments,
        [key]: event.data?.replace ? content : (state.segments[key] ?? '') + content,
      };

      return {
        ...state,
        status: state.status === 'idle' ? 'streaming' : state.status,
        segments,
        answer: joinSegments(segments),
      };
    }

    case 'thinking': {
      const key = segmentKey(event);
      const content = event.content ?? '';
      const thinkingSegments = {
        ...state.thinkingSegments,
        [key]: event.data?.replace ? content : (state.thinkingSegments[key] ?? '') + content,
      };

      return {
        ...state,
        status: state.status === 'idle' ? 'streaming' : state.status,
        thinkingSegments,
        thinking: joinSegments(thinkingSegments),
      };
    }

    case 'progress': {
      return {
        ...state,
        status: state.status === 'idle' ? 'streaming' : state.status,
        progress: event.content ?? '',
      };
    }

    case 'references': {
      return {
        ...state,
        references: mergeReferences(
          state.references,
          event.knowledge_references || (event.data?.knowledge_references as Array<WkReference> | undefined),
        ),
      };
    }

    case 'tool_call': {
      const toolName = event.data?.tool_name as string | undefined;
      const label =
        toolName === 'spawn_agent'
          ? '正在启动子任务…'
          : toolName === 'wait_agent'
            ? '等待子任务…'
            : event.content || '正在调用工具…';

      return {
        ...state,
        status: state.status === 'idle' ? 'streaming' : state.status,
        progress: label,
      };
    }

    case 'collaboration_status': {
      const data = event.data as
        | {
            group_id?: string;
            revision?: number;
            tasks?: Array<WkCollaborationTask>;
          }
        | undefined;

      if (!data?.tasks) {
        return {
          ...state,
          status: state.status === 'idle' ? 'streaming' : state.status,
          progress: '子任务运行中…',
        };
      }

      const revision = Number(data.revision ?? 0);

      if (revision && revision < state.collaborationRevision) {
        return state;
      }

      return {
        ...state,
        status: state.status === 'idle' ? 'streaming' : state.status,
        progress: '子任务运行中…',
        collaborationTasks: data.tasks,
        collaborationRevision: revision || state.collaborationRevision,
        collaborationGroupId: data.group_id || state.collaborationGroupId,
      };
    }

    case 'tool_result': {
      const references = referencesFromToolResult(event.data);

      return references.length ? { ...state, references: mergeReferences(state.references, references) } : state;
    }

    case 'session_title': {
      return {
        ...state,
        title: event.content || (event.data?.title as string | undefined) || state.title,
      };
    }

    case 'complete': {
      const finalContent = (event.data?.final_content as string | undefined) || event.content || state.answer;

      return {
        ...state,
        status: 'complete',
        terminalType: 'complete',
        answer: state.answer || finalContent,
      };
    }

    case 'stop': {
      return { ...state, status: 'stopped', terminalType: 'stop' };
    }

    case 'error': {
      return {
        ...state,
        status: 'error',
        terminalType: 'error',
        error: event.content || (event.data?.error as string | undefined) || '生成失败',
      };
    }

    default: {
      return state;
    }
  }
}

/** continue-stream replays from offset 0; drop the partial local copy first. */
export function prepareForReplay(state: StreamState): StreamState {
  return {
    ...state,
    status: 'streaming',
    answer: '',
    segments: {},
    thinking: '',
    thinkingSegments: {},
    progress: '',
    references: [],
    collaborationTasks: [],
    collaborationRevision: 0,
    collaborationGroupId: null,
    error: null,
    terminalType: null,
  };
}
