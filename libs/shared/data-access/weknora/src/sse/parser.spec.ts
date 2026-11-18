import { createSseParser, parseSseFrame } from './parser';

describe('SSE parser', () => {
  it('parses event, data and id fields', () => {
    expect(parseSseFrame('event: message\ndata: {"response_type":"answer"}\nid: 42')).toEqual({
      event: 'message',
      data: '{"response_type":"answer"}',
      id: '42',
    });
  });

  it('joins multi-line data and ignores comments', () => {
    expect(parseSseFrame(': keep-alive\nevent: message\ndata: line one\ndata: line two')).toEqual({
      event: 'message',
      data: 'line one\nline two',
    });
  });

  it('handles frames split across chunks and CRLF', () => {
    const frames: Array<string> = [];
    const parser = createSseParser((frame) => frames.push(frame.data));

    parser.push('event: message\r\ndata: {"response_type":"ans');
    parser.push('wer","content":"你"}\r\n\r\n');
    parser.push('data: {"response_type":"complete"}\n\n');

    expect(frames).toEqual(['{"response_type":"answer","content":"你"}', '{"response_type":"complete"}']);
  });

  it('flushes a trailing frame without a blank line', () => {
    const frames: Array<string> = [];
    const parser = createSseParser((frame) => frames.push(frame.data));

    parser.push('data: {"response_type":"heartbeat"}');
    parser.flush();

    expect(frames).toEqual(['{"response_type":"heartbeat"}']);
  });

  it('ignores comment-only blocks', () => {
    const frames: Array<string> = [];
    const parser = createSseParser((frame) => frames.push(frame.data));

    parser.push(': ping\n\n');

    expect(frames).toEqual([]);
  });
});
