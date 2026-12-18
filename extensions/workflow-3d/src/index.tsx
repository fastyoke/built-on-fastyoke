/**
 * workflow-3d — a FastYoke extension that renders any FSM schema as a 3D
 * station graph, streams live job transitions as moving orbs, and opens a
 * click-to-inspect `event_log` drawer that can also fire transitions.
 *
 * Manifest page: `workflow-3d` (full-bleed; picks any active workflow).
 * Manifest block: `custom:workflow_3d`. Config:
 *   schema_name  (required) — the workflow to render, e.g. "shipment_lifecycle"
 *   entity_kind  (optional) — narrows the schema lookup and resolves record titles
 *   title_field  (optional, default "title") — record field shown in the inspector
 *   height       (optional CSS length, default "100%")
 */
export { Workflow3D } from './Workflow3D';
export { Workflow3DPage } from './Workflow3DPage';
export { Workflow3D as default } from './Workflow3D';
