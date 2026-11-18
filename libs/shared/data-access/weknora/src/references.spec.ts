import { extractMessageReferences, referencesFromAgentSteps } from './references';
import type { WkMessage } from './types';

const searchResultStep = {
  tool_calls: [
    {
      id: 'call-1',
      name: 'search_knowledge',
      result: {
        data: {
          tool_name: 'search_knowledge',
          display_type: 'search_results',
          success: true,
          results: [
            {
              chunk_id: 'chunk-1',
              knowledge_id: 'doc-1',
              knowledge_title: 'M0 颜色代号',
              content: '蓝色海豚',
              chunk_index: 0,
              score: 0.96,
            },
          ],
        },
      },
    },
  ],
};

describe('history references', () => {
  it('rebuilds references from persisted agent_steps', () => {
    const references = referencesFromAgentSteps([searchResultStep]);

    expect(references).toEqual([
      expect.objectContaining({
        id: 'chunk-1',
        knowledge_id: 'doc-1',
        knowledge_title: 'M0 颜色代号',
        content: '蓝色海豚',
        score: 0.96,
      }),
    ]);
  });

  it('prefers server references and merges agent-step references', () => {
    const message = {
      knowledge_references: [{ id: 'chunk-0', knowledge_id: 'doc-1', knowledge_title: 'M0 颜色代号' }],
      agent_steps: [searchResultStep],
    } as unknown as Pick<WkMessage, 'knowledge_references' | 'agent_steps'>;

    expect(extractMessageReferences(message).map((reference) => reference.id)).toEqual(['chunk-0', 'chunk-1']);
  });

  it('returns an empty list when there is nothing to rebuild', () => {
    expect(extractMessageReferences({ knowledge_references: [], agent_steps: [] })).toEqual([]);
  });
});
