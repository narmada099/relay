# Relay architecture

```mermaid
flowchart LR
  UI[React workbench] --> API[Express API]
  API --> Engine[Run engine]
  API --> DB[(PostgreSQL)]
  Engine --> DB
  Engine --> Models[Anthropic or OpenAI]
  Engine --> Policy[Tool scope and workspace policy]
  Policy --> Tools[Isolated fixture tools]
  Policy --> Review[Human review]
  Review --> UI
```

A comparison snapshots each selected test case and creates one run per model and case. An in-process queue starts up to four runs at a time. Each model turn records the structured action, inputs, tool outcome, reported usage, and active latency. Repeatable verdicts come from an exact-answer check and, where applicable, an artifact content check.

The policy engine checks the case scope and the workspace rule before any tool runs. A review request freezes the exact inputs and persists the run in a waiting state. Approval is consumed once, under a database lock. The engine checks the policy again before executing the approved call.

Failed tool steps retain the pre-call fixture state and history. Replay creates a new run linked to the failed step, restores its checkpoint, and checks current policy before executing corrected inputs. The original trace remains available for comparison.

PostgreSQL stores the workspace in a transactional JSONB row. This keeps trace, approval, and artifact updates atomic in a single-instance workbench. The row is locked during writes. The model request runs outside the database transaction. On restart an interrupted run is marked as failed, with a replay checkpoint, and pending approvals remain reviewable. The runtime supports one agent worker instance per workspace.

The server holds provider keys. A live evaluation sends the task and relevant tool outputs to the chosen provider. Demo execution uses an isolated deterministic fixture agent. Agent tools have no outbound network connector.
