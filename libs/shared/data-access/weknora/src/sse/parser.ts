export interface SseFrame {
  event: string;
  data: string;
  id?: string;
}

export interface SseParser {
  push(chunk: string): void;
  flush(): void;
}

export function parseSseFrame(block: string): SseFrame | null {
  let event = 'message';
  let id: string | undefined;
  const data: Array<string> = [];

  for (const line of block.split('\n')) {
    if (!line || line.startsWith(':')) {
      continue;
    }

    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);

    if (value.startsWith(' ')) {
      value = value.slice(1);
    }

    if (field === 'event') {
      event = value || 'message';
    } else if (field === 'data') {
      data.push(value);
    } else if (field === 'id') {
      id = value;
    }
  }

  if (data.length === 0) {
    return null;
  }

  return { event, data: data.join('\n'), ...(id ? { id } : {}) };
}

export function createSseParser(onFrame: (frame: SseFrame) => void): SseParser {
  let buffer = '';

  const drain = (): void => {
    let separator = buffer.indexOf('\n\n');

    while (separator !== -1) {
      const block = buffer.slice(0, separator);
      buffer = buffer.slice(separator + 2);

      if (block.trim()) {
        const frame = parseSseFrame(block);

        if (frame) {
          onFrame(frame);
        }
      }

      separator = buffer.indexOf('\n\n');
    }
  };

  return {
    push(chunk: string): void {
      buffer += chunk.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
      drain();
    },
    flush(): void {
      if (!buffer.trim()) {
        buffer = '';

        return;
      }

      const frame = parseSseFrame(buffer);
      buffer = '';

      if (frame) {
        onFrame(frame);
      }
    },
  };
}
