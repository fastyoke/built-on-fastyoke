import type { SocketFactory, WebSocketLike } from '@fastyoke/sdk';

export interface FyConfig { apiUrl: string; tenantId: string; token: string }

export function readConfig(env: Record<string, string | undefined>): FyConfig {
  const apiUrl = env.VITE_FASTYOKE_API_URL;
  const tenantId = env.VITE_FASTYOKE_TENANT_ID;
  const token = env.VITE_FASTYOKE_TOKEN;
  if (!apiUrl || !tenantId || !token) {
    throw new Error('Missing FastYoke env. Run `pnpm provision` at the repo root, then restart Vite.');
  }
  return { apiUrl, tenantId, token };
}

export function buildFetcher(token: string): typeof fetch {
  return (input, init = {}) => {
    const headers = new Headers(init.headers);
    headers.set('authorization', `Bearer ${token}`);
    return fetch(input, { ...init, headers });
  };
}

/**
 * The backend authenticates `/api/v1/ws` from `?token=` (or a same-origin
 * session cookie) and derives the tenant from the verified JWT. The published
 * SDK 0.3.0 `RealtimeClient` only appends `tenant_id`, and this app runs
 * cross-origin (:5205 → :8080) so no cookie rides along — append the token
 * here. Drop this once a published SDK sends the token itself.
 */
export function buildSocketFactory(token: string): SocketFactory {
  return (url) => {
    const u = new URL(url);
    u.searchParams.set('token', token);
    // A DOM WebSocket is what the SDK's default factory returns too; the cast
    // only bridges WebSocketLike's narrower handler parameter types.
    return new WebSocket(u.toString()) as unknown as WebSocketLike;
  };
}
