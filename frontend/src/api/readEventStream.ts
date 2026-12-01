/** Read a POST event stream once. Returning from the callback closes the stream. */
export async function readEventStream<Result>(
  response: Response,
  signal: AbortSignal,
  onData: (data: string) => Result | undefined,
  unavailable: string,
  closed: string,
): Promise<Result> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error(unavailable);
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      signal.throwIfAborted();
      const chunk = await reader.read();
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
      let boundary: RegExpExecArray | null;
      while ((boundary = /\r?\n\r?\n/.exec(buffer))) {
        const block = buffer.slice(0, boundary.index);
        buffer = buffer.slice(boundary.index + boundary[0].length);
        const data = block
          .split(/\r?\n/)
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).trimStart())
          .join('\n');
        if (!data) continue;
        signal.throwIfAborted();
        const result = onData(data);
        if (result !== undefined) return result;
      }
    }
    signal.throwIfAborted();
    throw new Error(closed);
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
