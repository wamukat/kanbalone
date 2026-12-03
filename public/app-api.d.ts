export const apiMutationOrigin: string | null;
export function api(url: string | URL, init?: RequestInit): Promise<unknown>;
export function createSendJson(apiClient: typeof api): (
  url: string,
  options: { method: string; body?: unknown },
) => Promise<unknown>;
