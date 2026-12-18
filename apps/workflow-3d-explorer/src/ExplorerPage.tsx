import { useExtensionRegistry } from '@fastyoke/sdk';

const BLOCK_TYPE = 'custom:workflow_3d';
const CONFIG = {
  schema_name: 'shipment_lifecycle',
  entity_kind: 'shipment',
  title_field: 'title',
};

export function ExplorerPage() {
  const { componentsByBlockType, loading } = useExtensionRegistry();
  const Explorer = componentsByBlockType.get(BLOCK_TYPE);

  if (loading) return <div style={{ padding: 16 }}>Loading the 3D Workflow extension…</div>;
  if (!Explorer) {
    return (
      <div style={{ padding: 16 }}>
        3D Workflow extension not installed. Run <code>pnpm build &amp;&amp; pnpm provision</code> to upload it, then reload.
      </div>
    );
  }
  return <Explorer config={CONFIG} />;
}

// FALLBACK (only if registry loading is blocked at runtime — same component, imported directly):
//   import { Workflow3D } from '@gallery/workflow-3d/src/index';
//   return <Workflow3D config={CONFIG} />;
// The registry path is the showcase: the bundle (three.js included) is
// uploaded to the tenant and blob-imported by the SDK at runtime.
