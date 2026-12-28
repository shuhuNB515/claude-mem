import { describe, expect, it } from 'bun:test';
import { readCappedBodyText, readCappedErrorBody, ResponseBodyTooLargeError } from '../../src/shared/capped-error-body.js';

describe('readCappedErrorBody reader ownership', () => {

  it('cancels and unlocks the stream after reaching the byte cap', async () => {
    let cancelled = false;
    const response = new Response(new ReadableStream({
      start(controller) { controller.enqueue(new TextEncoder().encode('abcdef')); },
      cancel() { cancelled = true; },
    }));
    expect(await readCappedErrorBody(response, 3)).toBe('abc');
    expect(cancelled).toBe(true);
    expect(response.body?.locked).toBe(false);
  });

  it('decodes a UTF-8 character split between chunks', async () => {
    const bytes = new TextEncoder().encode('rate limited ✓');
    const response = new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(bytes.slice(0, -1));
        controller.enqueue(bytes.slice(-1));
        controller.close();
      },
    }));
    expect(await readCappedErrorBody(response)).toBe('rate limited ✓');
  });

  it('unlocks the stream when a read rejects', async () => {
    const response = new Response(new ReadableStream({
      pull() { return Promise.reject(new Error('stream broke')); },
    }));
    await expect(readCappedErrorBody(response, 10)).rejects.toThrow('stream broke');
    expect(response.body?.locked).toBe(false);
  });

  it('cancels immediately without reading when maxBytes is 0, negative, or NaN', async () => {
    let pulled = 0;
    let cancelled = 0;
    for (const cap of [0, -5, Number.NaN]) {
      const response = new Response(new ReadableStream({
        pull(controller) {
          pulled++;
          controller.enqueue(new TextEncoder().encode('should-not-read'));
        },
        cancel() { cancelled++; },
      }));
      expect(await readCappedErrorBody(response, cap)).toBe('');
      expect(response.body?.locked).toBe(false);
    }
    expect(pulled).toBe(0);
    expect(cancelled).toBe(3);
  });

  it('rejects negative or non-finite maxBytes in readCappedBodyText without pulling and unlocks', async () => {
    let pulled = 0;
    let cancelled = false;
    const response = new Response(new ReadableStream({
      pull(controller) {
        pulled++;
        controller.enqueue(new TextEncoder().encode('x'));
      },
      cancel() { cancelled = true; },
    }));
    await expect(readCappedBodyText(response, -1)).rejects.toThrow(ResponseBodyTooLargeError);
    expect(pulled).toBe(0);
    expect(cancelled).toBe(true);
    expect(response.body?.locked).toBe(false);
  });
});
