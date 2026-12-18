import { useEffect, useState } from 'react';
import { useFastYoke, type SchemaResponse } from '@fastyoke/sdk';
import { Workflow3D } from './Workflow3D';

/**
 * Full-bleed page (`pages[]` in the manifest) for a FastYoke custom page.
 * Lists the tenant's active workflows and renders the chosen one in 3D, so
 * the extension is useful the moment it is installed, with no block config.
 */
export function Workflow3DPage() {
  const { schemas } = useFastYoke();
  const [active, setActive] = useState<SchemaResponse[] | null>(null);
  const [chosen, setChosen] = useState<string>('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    schemas.list()
      .then((list) => {
        if (!live) return;
        const rows = list
          .filter((s) => s.is_active && (s.schema_json.transitions?.length ?? 0) > 0)
          .sort((a, b) => a.name.localeCompare(b.name));
        setActive(rows);
        const fromUrl = new URLSearchParams(window.location.search).get('workflow');
        setChosen(rows.find((s) => s.name === fromUrl)?.name ?? rows[0]?.name ?? '');
      })
      .catch((e) => live && setError(e instanceof Error ? e.message : String(e)));
    return () => { live = false; };
  }, [schemas]);

  const schema = active?.find((s) => s.name === chosen);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100vh', background: '#020617', color: '#e2e8f0',
      fontFamily: 'ui-sans-serif, system-ui, sans-serif' }}>
      <header style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 16px', borderBottom: '1px solid #1e293b' }}>
        <strong>3D Workflow Explorer</strong>
        {active && active.length > 0 && (
          <label style={{ fontSize: 13, color: '#94a3b8' }}>
            Workflow{' '}
            <select value={chosen} onChange={(e) => setChosen(e.target.value)} aria-label="Workflow"
              style={{ background: '#0f172a', color: '#f8fafc', border: '1px solid #334155', borderRadius: 6, padding: '3px 6px' }}>
              {active.map((s) => <option key={s.id} value={s.name}>{s.name}</option>)}
            </select>
          </label>
        )}
      </header>
      <main style={{ flex: 1, minHeight: 0, padding: 12 }}>
        {error && <div role="alert" style={{ color: '#fca5a5' }}>{error}</div>}
        {active && active.length === 0 && <div>No active workflows with transitions in this tenant yet.</div>}
        {schema && (
          <Workflow3D
            key={schema.name}
            config={{ schema_name: schema.name, entity_kind: schema.entity_name ?? undefined, title_field: 'title' }}
          />
        )}
      </main>
    </div>
  );
}
