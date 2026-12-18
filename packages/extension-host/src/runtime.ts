import * as React from 'react';
import * as JsxRuntime from 'react/jsx-runtime';
import * as ReactDOM from 'react-dom';
import * as ReactDOMClient from 'react-dom/client';
import * as FastYokeSdk from '@fastyoke/sdk';

/**
 * Park this app's React, ReactDOM and SDK instances where the
 * `/fy-shared/*` shims (see ./vite-plugin.mjs) re-export them, so uploaded
 * extension bundles render against the same instances — same hooks
 * dispatcher, same <FastYokeProvider> context — as they do in the FastYoke
 * shell. Call once in main.tsx, before the first render.
 */
export function exposeSharedModules(): void {
  (globalThis as Record<string, unknown>).__FY_SHARED__ = {
    react: React,
    'react/jsx-runtime': JsxRuntime,
    'react-dom': ReactDOM,
    'react-dom/client': ReactDOMClient,
    '@fastyoke/sdk': FastYokeSdk,
  };
}

/**
 * `/api/v1/ws` authenticates from `?token=` (or a same-origin session
 * cookie) and derives the tenant from the verified JWT. The published SDK
 * 0.3.0 `RealtimeClient` only appends `tenant_id`, and a gallery app calls
 * the backend cross-origin, so pass this as `<FastYokeProvider socketFactory>`.
 * Drop it once a published SDK sends the token itself.
 */
export function tokenSocketFactory(token: string): FastYokeSdk.SocketFactory {
  return (url) => {
    const u = new URL(url);
    u.searchParams.set('token', token);
    // A DOM WebSocket is what the SDK's default factory returns too; the cast
    // only bridges WebSocketLike's narrower handler parameter types.
    return new WebSocket(u.toString()) as unknown as FastYokeSdk.WebSocketLike;
  };
}
