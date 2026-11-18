import type { WkMessage, WkReference, WkStreamEvent } from './types';

const dedupeReferences = (references: Array<WkReference>): Array<WkReference> => {
  const byId = new Map<string, WkReference>();

  for (const reference of references) {
    if (reference.id) {
      byId.set(reference.id, reference);
    }
  }

  return [...byId.values()];
};

/**
 * Agent mode retrieves documents with `search_knowledge` or `read_document`
 * instead of emitting a dedicated references event. Both tool results carry
 * enough data to rebuild the citation list the web client shows.
 */
export const referencesFromToolResult = (data: WkStreamEvent['data']): Array<WkReference> => {
  if (!data || data.success === false) {
    return [];
  }

  if (data.tool_name === 'search_knowledge' || data.display_type === 'search_results') {
    const results = data.results as Array<Record<string, unknown>> | undefined;

    if (!results?.length) {
      return [];
    }

    return results.map((result, index) => ({
      id: String(result.chunk_id || result.id || `${result.knowledge_id}:${index}`),
      knowledge_id: result.knowledge_id as string | undefined,
      knowledge_base_id: result.knowledge_base_id as string | undefined,
      knowledge_title: result.knowledge_title as string | undefined,
      content: result.content as string | undefined,
      chunk_index: (result.chunk_index as number | undefined) ?? index,
      chunk_type: result.chunk_type as string | undefined,
      score: result.score as number | undefined,
      match_type: result.match_type as string | undefined,
    }));
  }

  if (data.tool_name !== 'read_document' && data.display_type !== 'knowledge_chunks_list') {
    return [];
  }

  const document = data.document as
    { knowledge_id?: string; title?: string; file_name?: string; metadata?: { content?: string } } | undefined;
  const knowledgeId = (data.knowledge_id as string | undefined) || document?.knowledge_id;
  const title = (data.knowledge_title as string | undefined) || document?.title;
  const fileName = document?.file_name;
  const content = document?.metadata?.content;
  const chunks = data.chunks as Array<Record<string, unknown>> | undefined;
  const chunkIds = (data.chunk_ids as Array<string> | undefined) ?? [];

  if (chunks?.length) {
    return chunks.map((chunk, index) => ({
      id: String(chunk.chunk_id || chunk.id || `${knowledgeId}:${index}`),
      knowledge_id: (chunk.knowledge_id as string | undefined) || knowledgeId,
      knowledge_title: title,
      knowledge_filename: fileName,
      chunk_index: (chunk.chunk_index as number | undefined) ?? index + 1,
      content: chunk.content as string | undefined,
    }));
  }

  if (chunkIds.length) {
    return chunkIds.map((chunkId, index) => ({
      id: chunkId,
      knowledge_id: knowledgeId,
      knowledge_title: title,
      knowledge_filename: fileName,
      chunk_index: index + 1,
      content,
    }));
  }

  if (!knowledgeId) {
    return [];
  }

  return [
    {
      id: knowledgeId,
      knowledge_id: knowledgeId,
      knowledge_title: title,
      knowledge_filename: fileName,
      content,
    },
  ];
};

/**
 * Persisted agent messages keep their tool calls in `agent_steps`; the SSE
 * `knowledge_references` array is empty for this transport. Rebuild the
 * citations from the same tool-result shape used by the live reducer.
 */
export const referencesFromAgentSteps = (steps?: Array<Record<string, unknown>>): Array<WkReference> => {
  const references: Array<WkReference> = [];

  for (const step of steps ?? []) {
    const toolCalls = step.tool_calls as Array<Record<string, unknown>> | undefined;

    for (const toolCall of toolCalls ?? []) {
      const result = toolCall.result as { data?: WkStreamEvent['data'] } | undefined;
      const data = (result?.data ?? toolCall.data) as WkStreamEvent['data'];

      if (data) {
        references.push(...referencesFromToolResult(data));
      }
    }
  }

  return dedupeReferences(references);
};

export const extractMessageReferences = (
  message: Pick<WkMessage, 'knowledge_references' | 'agent_steps'>,
): Array<WkReference> =>
  dedupeReferences([...(message.knowledge_references ?? []), ...referencesFromAgentSteps(message.agent_steps)]);
