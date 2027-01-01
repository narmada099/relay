# Relay

Relay is a developer workbench for inspecting AI agent runs. Start a single run or compare Claude Sonnet 4.6 and GPT-4.1 on the same tests. Every run records model action summaries, tool inputs and outputs, permission checks, approval decisions, and the final evaluation.

## Failure and replay demo

![A failed fixture read, the replay dialog, and the successful linked run](docs/replay.gif)

[Try the replay walkthrough](docs/replay.md) · [Architecture](docs/architecture.md) · [Measured demo results](docs/demo-results.md)

## Run locally

Requires Node.js 22 or Docker Compose.

```sh
npm ci
npm run build
npm start
```

Open **http://localhost:3000**. The local app uses an embedded PostgreSQL engine and persists its workspace in `.relay/postgres`. Use `npm run dev` for development, or point `DATABASE_URL` to an external PostgreSQL instance.

```sh
docker compose up --build
```

Compose runs the app and PostgreSQL 17. The database uses a named volume. The app listens on host port 3000 by default.

## Connect live models

Copy `.env.example` to `.env` and set `ANTHROPIC_API_KEY` and `OPENAI_API_KEY` for the providers you want to run. Restart the server and choose **Live** when launching an evaluation. Live runs send case prompts and any returned fixture data to the selected providers.

The sample suite contains illustrative results. New **Demo** runs use a deterministic local agent. Both are labeled in their run traces. The comparison batch selector scopes charts to a particular evaluation. Success rate uses completed runs and latency excludes time spent waiting for a reviewer. Costs are estimates based on usage reported by the live provider and the model rates in `shared.ts`.

## Replay and approval

Open a failed step to replay from its recorded state. Tool replays accept corrected JSON inputs and create a new trace linked to the original. The new run evaluates the current workspace policy and the original test case's tool scope. Approval applies only to one call. The approval queue preserves requests across restarts.

The fixture tools can read case data or write an isolated artifact. Outbound network access from agent tools is disabled. The app is designed for a personal or private workspace. Set `RELAY_REVIEWER_KEY` to require a separate key for approval and policy changes.

## Verify

```sh
npm run build
npm test
```

With Relay running in a fresh demo workspace, verify the HTTP workflow against the active database.

```sh
npm run verify:demo
```

CI runs this check against PostgreSQL 17 with a reviewer key. Set the same `RELAY_REVIEWER_KEY` in the client shell if the server requires it.

## Measure a comparison

```sh
npm run benchmark
npm run benchmark -- --live
```

The benchmark uses the same five read-only cases for both model labels and reports elapsed latency, success counts, estimated cost, and failure reasons. Demo execution measures the local engine and uses no provider APIs. Live execution requires both provider keys on the server and makes billable requests. Set `RELAY_BENCH_REPETITIONS` to change the sample size or `RELAY_URL` to select a local instance.

To run the same live evaluation on GitHub, add `ANTHROPIC_API_KEY` and `OPENAI_API_KEY` as repository Actions secrets and start **Relay live benchmark** from the Actions tab. The workflow runs on demand. Each repetition launches five cases per provider. It saves an aggregate report as a workflow artifact and job summary.
