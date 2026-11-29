import type { SampleFetcher } from './sampled-piano.js';

export const browserSampleFetcher: SampleFetcher = async (url, signal) => {
  const fetchFn = globalThis.fetch;
  if (typeof fetchFn !== 'function') {
    throw new Error('Fetch API is unavailable');
  }
  const response = await fetchFn(url, {
    signal,
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
  });
  return {
    status: response.status,
    contentType: response.headers?.get?.('content-type') ?? undefined,
    arrayBuffer: () => response.arrayBuffer(),
  };
};
