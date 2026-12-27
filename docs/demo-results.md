# Demo execution check

The deterministic demo agent ran five read-only fixtures under both model labels. These measurements describe Relay’s local engine. No provider API was called.

Measured 2026-12-27T16:21:49.802Z with 3 repetitions. Elapsed latency includes queue and persistence time.

| Model | Passed | Total | Mean elapsed | p95 elapsed | API cost | Failures |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| Claude Sonnet 4.6 | 15 | 15 | 1603.2 ms | 2450 ms | $0.0000 | None |
| GPT-4.1 | 15 | 15 | 1587.3 ms | 2650 ms | $0.0000 | None |
