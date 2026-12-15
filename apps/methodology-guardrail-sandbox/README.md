# Methodology Guardrail Sandbox

**AI agent proposes, deterministic FSM decides.**

An executable reference workflow demonstrating how an untrusted or probabilistic AI agent can author a rules-based investment methodology ("tilt") while a deterministic state machine enforces risk, concentration, and statistical validation invariants before capital can be touched.

## What This Demonstrates

1. **Illegal State Jumps Refused (`draft_proposed` -> `approved_for_execution`):**
   An agent cannot bypass backtest verification to promote a strategy straight to live execution.
2. **Guard-Gated Risk & Validation Invariants (`tilt-grid-mod-v1` vs `v2`):**
    - `v1` proposes a 28% single-asset concentration (`2800 bps`) -> **refused** by the JSONLogic guard (`max_single_asset_weight_bps <= 1500`).
    - `v2` caps single-asset weight at 12% (`1200 bps`), passes point-in-time look-ahead checks, and clears held-out Sharpe after transaction costs (`1.08 >= 0.75`) -> **promoted** to `backtest_verified`.
3. **Idempotent Promotion (`client_key` Replay):**
   Replaying `promote_to_live` with the same `client_key` returns the original committed transition without duplicate side effects.
4. **Tamper-Evident Admin Override (`emergency_suspend`):**
   Halting a live methodology requires `portfolio_risk_admin` authority and a mandatory `override_rationale`, written permanently to the append-only event log.

## Run Locally

```bash
pnpm backend:up
pnpm provision
pnpm --filter methodology-guardrail demo
