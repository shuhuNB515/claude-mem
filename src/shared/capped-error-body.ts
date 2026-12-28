/** Error bodies are read at most this far: the classifiers need the head, never megabytes. */
export const MAX_ERROR_BODY_BYTES = 64 * 1024;

/**
 * Read at most MAX_ERROR_BODY_BYTES of a failed response's body as text, then
 * cancel the rest. An error path must not buffer an unbounded body (a proxy's
 * HTML page, a gateway echoing the whole request) to classify it. Shared by the
 * worker providers and the server generation providers.
 */
export async function readCappedErrorBody(response: Response, maxBytes: number = MAX_ERROR_BODY_BYTES): Promise<string> {
  if (!response.body) return '';
  const limit = Number.isFinite(maxBytes) ? Math.max(0, maxBytes) : 0;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let bytesRead = 0;
  let finished = false;
  try {
    while (bytesRead < limit) {
      const { done, value } = await reader.read();
      if (done) {
        finished = true;
        return text + decoder.decode();
      }
      const remainingBytes = limit - bytesRead;
      const chunk = value.byteLength > remainingBytes ? value.subarray(0, remainingBytes) : value;
      bytesRead += chunk.byteLength;
      text += decoder.decode(chunk, { stream: true });
    }
    return text + decoder.decode();
  } finally {
    if (!finished) {
      try {
        await reader.cancel();
      } catch {
        // The body already failed or closed; preserve the original error/result.
      }
    }
    reader.releaseLock();
  }
}

/** A response body `readCappedBodyText` refused because it passed the caller's cap. */
export class ResponseBodyTooLargeError extends Error {
  constructor(readonly maxBytes: number) {
    super(`response body exceeds the ${maxBytes} byte cap`);
    this.name = 'ResponseBodyTooLargeError';
  }
}

/**
 * Read a response body of at most `maxBytes` as text, refusing anything larger
 * with a `ResponseBodyTooLargeError`.
 *
 * Unlike `readCappedErrorBody`, a body past the cap is an error: a caller that
 * parses what it read must never parse a silently truncated document.
 */
export async function readCappedBodyText(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let bytesRead = 0;
  let finished = false;
  try {
    if (!Number.isFinite(maxBytes) || maxBytes < 0) {
      throw new ResponseBodyTooLargeError(maxBytes);
    }
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        finished = true;
        break;
      }
      bytesRead += value.byteLength;
      if (bytesRead > maxBytes) {
        throw new ResponseBodyTooLargeError(maxBytes);
      }
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    if (!finished) {
      try {
        await reader.cancel();
      } catch {
        // The body already finished or already failed; the error above wins.
      }
    }
    reader.releaseLock();
  }
  return text + decoder.decode();
}
