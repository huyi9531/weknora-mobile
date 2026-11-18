import { formatAnswerWithCitations, mergeReferences } from './citations';
import type { WkReference } from './types';

const references: Array<WkReference> = [
  {
    id: 'chunk-1',
    knowledge_id: 'doc-1',
    knowledge_title: '季度报告.pdf',
    content: '第一段',
    chunk_index: 0,
  },
  {
    id: 'chunk-2',
    knowledge_id: 'doc-1',
    knowledge_title: '季度报告.pdf',
    content: '第二段',
    chunk_index: 1,
  },
  {
    id: 'chunk-3',
    knowledge_id: 'doc-2',
    knowledge_title: '会议纪要',
    content: '结论',
    chunk_index: 0,
  },
];

describe('citations', () => {
  it('merges chunks by document and keeps a stable order', () => {
    const documents = mergeReferences(references);

    expect(documents.map((document) => document.title)).toEqual(['季度报告.pdf', '会议纪要']);
    expect(documents[0].references).toHaveLength(2);
  });

  it('turns an inline kb tag into a clickable citation link', () => {
    const formatted = formatAnswerWithCitations('收入增长<kb doc="季度报告.pdf" chunk_id="chunk-2"/>。', references);

    expect(formatted).toBe('收入增长[1](citation-chunk-2)。');
  });

  it('uses the merged document index, not the chunk index', () => {
    const formatted = formatAnswerWithCitations('A<kb doc="季度报告.pdf"/> B<kb doc="会议纪要"/>', references);

    expect(formatted).toBe('A[1](citation-chunk-1) B[2](citation-chunk-3)');
  });

  it('removes unknown and partial tags instead of leaking markup', () => {
    expect(formatAnswerWithCitations('结果<kb doc="不存在"/>。', references)).toBe('结果。');
    expect(formatAnswerWithCitations('结果<kb doc="季度', references)).toBe('结果');
  });

  it('strips internal writing guidance blocks', () => {
    expect(formatAnswerWithCitations('<writing_guidance>No guidance</writing_guidance>答案', references)).toBe('答案');
  });

  it('supports web tags when the reference carries the URL', () => {
    const webReferences: Array<WkReference> = [
      {
        id: 'web-1',
        knowledge_title: 'Example',
        metadata: { url: 'https://example.com' },
      },
    ];

    expect(formatAnswerWithCitations('来源<web url="https://example.com"/>', webReferences)).toBe(
      '来源[1](citation-web-1)',
    );
  });
});
