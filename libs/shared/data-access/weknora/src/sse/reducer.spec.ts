/* eslint-disable @typescript-eslint/naming-convention -- SSE wire keys are snake_case */
import { applyStreamEvent, initialStreamState, prepareForReplay } from './reducer';
import type { WkStreamEvent } from '../types';

const event = (payload: Partial<WkStreamEvent> & { response_type: string }): WkStreamEvent => payload as WkStreamEvent;

describe('SSE reducer', () => {
  it('appends answer segments by event_id', () => {
    const first = applyStreamEvent(
      initialStreamState,
      event({ response_type: 'answer', id: 'req-1', content: '你', data: { event_id: 'seg-1' } }),
    );
    const second = applyStreamEvent(
      first,
      event({ response_type: 'answer', id: 'req-1', content: '好', data: { event_id: 'seg-1' } }),
    );

    expect(second.answer).toBe('你好');
    expect(second.status).toBe('streaming');
  });

  it('replaces a segment when replace is set', () => {
    const first = applyStreamEvent(
      initialStreamState,
      event({ response_type: 'answer', content: '草稿', data: { event_id: 'seg-1' } }),
    );
    const replaced = applyStreamEvent(
      first,
      event({ response_type: 'answer', content: '最终', data: { event_id: 'seg-1', replace: true } }),
    );

    expect(replaced.answer).toBe('最终');
  });

  it('overwrites progress and does not append it to the answer', () => {
    const progress = applyStreamEvent(
      initialStreamState,
      event({ response_type: 'progress', content: '第一步', data: { event_id: 'p-1' } }),
    );
    const updated = applyStreamEvent(
      progress,
      event({ response_type: 'progress', content: '第二步', data: { event_id: 'p-1' } }),
    );

    expect(updated.progress).toBe('第二步');
    expect(updated.answer).toBe('');
  });

  it('captures the assistant message id from agent_query', () => {
    const state = applyStreamEvent(
      initialStreamState,
      event({
        response_type: 'agent_query',
        id: 'request-1',
        session_id: 'session-1',
        data: { assistant_message_id: 'assistant-1', user_message_id: 'user-1' },
      }),
    );

    expect(state.assistantMessageId).toBe('assistant-1');
    expect(state.userMessageId).toBe('user-1');
    expect(state.sessionId).toBe('session-1');
  });

  it('merges references without duplicating chunk ids', () => {
    const first = applyStreamEvent(
      initialStreamState,
      event({
        response_type: 'references',
        knowledge_references: [
          { id: 'chunk-1', knowledge_id: 'doc-1', knowledge_title: 'A' },
          { id: 'chunk-2', knowledge_id: 'doc-1', knowledge_title: 'A' },
        ],
      }),
    );
    const second = applyStreamEvent(
      first,
      event({
        response_type: 'references',
        knowledge_references: [
          { id: 'chunk-2', knowledge_id: 'doc-1', knowledge_title: 'A' },
          { id: 'chunk-3', knowledge_id: 'doc-2', knowledge_title: 'B' },
        ],
      }),
    );

    expect(second.references.map((reference) => reference.id)).toEqual(['chunk-1', 'chunk-2', 'chunk-3']);
  });

  it('builds references from a read_document tool result', () => {
    const state = applyStreamEvent(
      initialStreamState,
      event({
        response_type: 'tool_result',
        data: {
          tool_name: 'read_document',
          success: true,
          knowledge_id: 'doc-1',
          knowledge_title: '季度报告.pdf',
          chunk_ids: ['chunk-1'],
          document: { file_name: '季度报告.pdf', metadata: { content: '第一段' } },
        },
      }),
    );

    expect(state.references).toEqual([
      expect.objectContaining({
        id: 'chunk-1',
        knowledge_id: 'doc-1',
        knowledge_title: '季度报告.pdf',
        content: '第一段',
      }),
    ]);
  });

  it('builds references from a search_knowledge tool result', () => {
    const state = applyStreamEvent(
      initialStreamState,
      event({
        response_type: 'tool_result',
        data: {
          tool_name: 'search_knowledge',
          display_type: 'search_results',
          success: true,
          results: [
            {
              chunk_id: 'chunk-1',
              knowledge_id: 'doc-1',
              knowledge_base_id: 'kb-1',
              knowledge_title: '季度报告.pdf',
              content: '第一段',
              chunk_index: 0,
              score: 0.93,
            },
          ],
        },
      }),
    );

    expect(state.references).toEqual([
      expect.objectContaining({
        id: 'chunk-1',
        knowledge_id: 'doc-1',
        knowledge_base_id: 'kb-1',
        knowledge_title: '季度报告.pdf',
        content: '第一段',
        score: 0.93,
      }),
    ]);
  });

  it('keeps error terminal even if complete arrives later', () => {
    const failed = applyStreamEvent(initialStreamState, event({ response_type: 'error', content: '模型未配置' }));
    const completed = applyStreamEvent(failed, event({ response_type: 'complete' }));

    expect(failed.status).toBe('error');
    expect(failed.error).toBe('模型未配置');
    expect(completed.status).toBe('error');
  });

  it('uses final_content when the stream carried no answer deltas', () => {
    const state = applyStreamEvent(
      initialStreamState,
      event({
        response_type: 'complete',
        data: { final_content: '最终答案' },
      }),
    );

    expect(state.status).toBe('complete');
    expect(state.answer).toBe('最终答案');
  });

  it('tracks collaboration tasks and clears them on replay', () => {
    const state = applyStreamEvent(
      initialStreamState,
      event({
        response_type: 'collaboration_status',
        data: {
          group_id: 'group-1',
          revision: 4,
          tasks: [
            {
              id: 'task-1',
              name: 'sea_essay',
              display_name: 'sea_essay',
              status: 'running',
              progress: { tool_name: 'search_knowledge' },
            },
          ],
        },
      }),
    );

    expect(state.collaborationTasks).toHaveLength(1);
    expect(state.collaborationTasks[0].progress?.tool_name).toBe('search_knowledge');
    expect(prepareForReplay(state).collaborationTasks).toEqual([]);
  });

  it('clears partial output for a replay', () => {
    const state = applyStreamEvent(
      initialStreamState,
      event({ response_type: 'answer', content: '半段', data: { event_id: 'seg-1' } }),
    );
    const replay = prepareForReplay(state);

    expect(replay.answer).toBe('');
    expect(replay.segments).toEqual({});
    expect(replay.assistantMessageId).toBe(state.assistantMessageId);
  });
});
