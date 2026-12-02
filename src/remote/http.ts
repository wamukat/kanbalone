export type RemoteFetchOptions = {
  providerLabel: string;
  timeoutMs?: number;
  maxRetries?: number;
  retryDelayMs?: number;
  fetchImpl?: typeof fetch;
};

const DEFAULT_TIMEOUT_MS = 15000;
const DEFAULT_MAX_RETRIES = 2;
const DEFAULT_RETRY_DELAY_MS = 100;

export async function fetchRemoteJson<T>(
  url: string,
  init: RequestInit = {},
  options: RemoteFetchOptions,
): Promise<T> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
  const retryDelayMs = options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;

  for (let attempt = 0; ; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    let readingSuccessfulBody = false;
    try {
      // Custom provider credential headers are not stripped on cross-origin redirects.
      // Never forward credentials or write bodies beyond the configured API endpoint.
      const response = await fetchImpl(url, { ...init, redirect: "manual", signal: controller.signal });
      if (response.status >= 300 && response.status < 400) {
        throw new Error(`${options.providerLabel} request redirected; configure the canonical API URL`);
      }
      if (response.ok) {
        if (response.status === 204) {
          return undefined as T;
        }
        readingSuccessfulBody = true;
        return await response.json() as T;
      }
      const shouldRetry = isRetryableStatus(response.status) && attempt < maxRetries;
      if (!shouldRetry) {
        const text = await response.text();
        throw new Error(`${options.providerLabel} request failed: ${response.status} ${text}`.trim());
      }
    } catch (error) {
      if (controller.signal.aborted || isAbortError(error)) {
        throw new Error(`${options.providerLabel} request timed out after ${timeoutMs}ms`);
      }
      // Successful body failures previously escaped the retry loop; retain that contract.
      if (readingSuccessfulBody || attempt >= maxRetries || !isRetryableFetchError(error)) throw error;
    } finally {
      clearTimeout(timeout);
      // Release unread response bodies as well, including retryable error responses.
      controller.abort();
    }
    // The previous attempt and any unread body are closed before backoff starts.
    await delay(retryDelayMs);
  }
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

function isRetryableFetchError(error: unknown): boolean {
  return error instanceof TypeError;
}

function delay(ms: number): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolve) => setTimeout(resolve, ms));
}
