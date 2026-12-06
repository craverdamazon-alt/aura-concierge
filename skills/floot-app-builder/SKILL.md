---
name: floot-app-builder
description: Coordinate designing, building, testing, and safely publishing full-stack apps using Floot MCP with Aura as the central architect.
---

# Floot + Aura App Builder Playbook

Use this playbook when the owner wants to design, build, test, or maintain an application using **Floot MCP**:

1. **Confirm Floot MCP Connectivity**:
   - Check whether `mcp_floot_*` tools are available in this turn.
   - If not connected yet, instruct the owner to open **Integrations → Floot (App Builder) → Add → Test** to complete the one-time OAuth 2.1 browser sign-in.
2. **Specification & Architecture First (Save Free-Tier Build Actions)**:
   - Before calling Floot build tools, draft a crisp spec covering: core user flows, pages, database tables, auth needs, and MVP scope.
   - Use `delegate_research` with `role: "development"` and `role: "qa"` if the app has multiple components or security considerations.
   - Present the spec briefly and confirm scope before starting heavy builds.
3. **Iterative Build & Verification**:
   - Send focused, structured build instructions to Floot MCP tools rather than vague prompts.
   - Inspect live previews, typecheck/test results, and server logs after each milestone.
   - Monitor free-tier daily build-action usage and avoid unnecessary rebuild loops.
4. **Mandatory Human-in-the-Loop Governance**:
   - **NEVER** publish to production, delete a project, modify billing/subscriptions, or connect payment gateways without explicit owner approval (Aura's MCP HITL gate enforces this automatically).
   - Keep trading credentials and prop-firm accounts completely outside Floot and the agent network.
5. **Local Documentation & Backups**:
   - Save project specifications, architecture notes, and release logs locally in the ArtCraft workspace (`floot-projects/<app-name>/`) via `artcraft_workspace` so the owner retains full local records on their PC.
