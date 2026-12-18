import { FastYokeProvider, ExtensionProvider } from '@fastyoke/sdk';
import { tokenSocketFactory } from '@gallery/extension-host';
import { readConfig, buildFetcher } from './fastyoke';
import { ExplorerPage } from './ExplorerPage';

export function App() {
  const cfg = readConfig(import.meta.env as Record<string, string | undefined>);
  return (
    <FastYokeProvider
      tenantId={cfg.tenantId}
      baseUrl={cfg.apiUrl}
      fetcher={buildFetcher(cfg.token)}
      socketFactory={tokenSocketFactory(cfg.token)}
    >
      <ExtensionProvider>
        <div style={{ display: 'flex', flexDirection: 'column', height: '100vh', color: '#e2e8f0', fontFamily: 'system-ui, sans-serif' }}>
          <header style={{ padding: '12px 16px', borderBottom: '1px solid #1e293b', fontWeight: 600 }}>
            3D Workflow Explorer <span style={{ color: '#64748b', fontWeight: 400 }}>· shipment lifecycle</span>
          </header>
          <main style={{ flex: 1, minHeight: 0, padding: 12 }}><ExplorerPage /></main>
        </div>
      </ExtensionProvider>
    </FastYokeProvider>
  );
}
