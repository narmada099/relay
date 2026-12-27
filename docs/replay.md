# Failure and replay walkthrough

1. Open **Overview** and select the failed **Documentation lookup** sample run.
2. Inspect the failed `read_fixture` step. The trace includes the requested key and the fixture tool error.
3. Select **Replay step** and start the replay with the recorded inputs. Relay opens a new run and links back to the failed trace.
4. Open the **Permission** step to verify the replay was checked against the current tool policy.
5. Open **Approvals** and review a pending **Report export**. Inspect the file name and content, approve the call, and open the run to verify the export.

To exercise corrected inputs, set the replay key to a missing fixture name on the first attempt and restore the original key on the next replay. The original and failed attempts remain available for comparison.

Run the HTTP-level walkthrough against a fresh local demo workspace with `npm run verify:demo`. It checks failure, correction, replay lineage, approval, and validation.
