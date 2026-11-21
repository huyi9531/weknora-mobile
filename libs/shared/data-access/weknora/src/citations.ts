import type { WkReference } from './types';

export interface CitationDocument {
  key: string;
  title: string;
  references: Array<WkReference>;
}

const documentKey = (reference: WkReference): string =>
  reference.knowledge_id || reference.knowledge_title || reference.knowledge_filename || reference.id;

const documentTitle = (reference: WkReference): string =>
  reference.knowledge_title ||
  reference.knowledge_filename ||
  (reference.metadata?.title as string | undefined) ||
  '未命名文档';

export function mergeReferences(references: Array<WkReference> = []): Array<CitationDocument> {
  const documents = new Map<string, CitationDocument>();
  const seenChunks = new Set<string>();

  for (const reference of references) {
    const key = documentKey(reference);

    if (!key) {
      continue;
    }

    let document = documents.get(key);

    if (!document) {
      document = { key, title: documentTitle(reference), references: [] };
      documents.set(key, document);
    }

    const chunkKey = reference.id || `${key}:${reference.chunk_index ?? document.references.length}`;

    if (seenChunks.has(chunkKey)) {
      continue;
    }

    seenChunks.add(chunkKey);
    document.references.push(reference);
  }

  return [...documents.values()];
}

const attribute = (attributes: string, name: string): string | undefined => {
  const match = attributes.match(new RegExp(`${name}\\s*=\\s*"([^"]*)"`, 'i'));

  return match?.[1];
};

const resolveTag = (
  tag: string,
  attributes: string,
  documents: Array<CitationDocument>,
): { index: number; reference: WkReference } | null => {
  const chunkId = attribute(attributes, 'chunk_id');
  const knowledgeId = attribute(attributes, 'knowledge_id');
  const doc = attribute(attributes, 'doc');
  const url = attribute(attributes, 'url');

  for (let index = 0; index < documents.length; index += 1) {
    const document = documents[index];

    if (tag === 'web') {
      const reference = document.references.find(
        (item) =>
          (url && ((item.metadata?.url as string | undefined) === url || item.id === url)) ||
          (doc && (item.knowledge_title === doc || item.knowledge_filename === doc)),
      );

      if (reference) {
        return { index, reference };
      }

      continue;
    }

    // A tag may carry both doc and chunk_id. The chunk id is the precise
    // selector, so resolve it before falling back to the document name.
    const reference = document.references.find(
      (item) =>
        (chunkId && (item.id === chunkId || String(item.chunk_index ?? '') === chunkId)) ||
        (knowledgeId && item.knowledge_id === knowledgeId) ||
        (doc && (item.knowledge_title === doc || item.knowledge_filename === doc || item.knowledge_id === doc)),
    );

    if (reference && chunkId) {
      const exact = document.references.find(
        (item) => item.id === chunkId || String(item.chunk_index ?? '') === chunkId,
      );

      if (exact) {
        return { index, reference: exact };
      }
    }

    if (reference) {
      return { index, reference };
    }
  }

  return null;
};

const markdownCodeSegment = /(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]*`)/g;

/**
 * Remove HTML tags that the mobile markdown renderer does not implement.
 * WeKnora documents can contain editor metadata such as `<sub>…</sub>`; the
 * model often copies it into an answer, where it would otherwise be displayed
 * as literal markup. Code examples must keep their original HTML.
 */
const stripHtmlOutsideCode = (value: string): string => {
  const strip = (segment: string): string =>
    segment
      .replace(/<br\s*\/?\s*>/gi, '\n')
      .replace(/<\/(?:p|div|li|tr|h[1-6])\s*>/gi, '\n')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;/gi, '\'')
      .replace(/<\/?[a-z][^>]*>/gi, '');

  return value
    .split(markdownCodeSegment)
    .map((segment, index) => (index % 2 === 0 ? strip(segment) : segment))
    .join('');
};

/**
 * Convert WeKnora's inline citation tags into markdown links the app's
 * markdown renderer already understands (`citation-<reference id>`).
 * Unknown tags are removed rather than leaking raw `<kb .../>` markup.
 */
export function formatAnswerWithCitations(text: string, references: Array<WkReference> = []): string {
  const documents = mergeReferences(references);

  let output = text.replace(/<writing_guidance>([\s\S]*?)<\/writing_guidance>/gi, '');
  output = output.replace(/<writing_guidance>[\s\S]*$/i, '');
  output = output.replace(/<(kb|web)\b([^>]*?)\/?>/gi, (_match, tag: string, attrs: string) => {
    const resolved = resolveTag(tag.toLowerCase(), attrs, documents);

    if (!resolved) {
      return '';
    }

    return `[${resolved.index + 1}](citation-${resolved.reference.id})`;
  });

  // A frame can end in the middle of a tag; hide it until the next frame.
  output = output.replace(/<(?:k|kb|w|web)(?:\s[^>]*)?$/i, '');
  output = stripHtmlOutsideCode(output);
  output = output.replace(/[ \t]{2,}/g, ' ');
  output = output.replace(/\s+([，。；：！？,.!?;:])/g, '$1');

  return output;
}
