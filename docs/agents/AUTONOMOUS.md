## 3. Autonomous mode (replaces the `gated` rules in ORCHESTRATION.md section 9)
- The owner updated the scope on 2026-12-30. Continue autonomously through M4 Signing. Finish the M4 closure steps, record the outcome in STATUS.md and stop. Do not begin M5 or any later milestone unless the owner explicitly asks. This applies on every resume and also when milestone pull requests must remain open.
- For each milestone:
  1. Create milestone/M<n> from the latest main.
  2. Break the milestone into task files.
  3. Run each task through one executor, then one fresh reviewer, exactly as ORCHESTRATION.md specifies.
  4. Merge approved tasks into the milestone branch.
- To close a milestone:
  1. Run the full milestone review (ORCHESTRATION.md section 6), including the exit test.
  2. Open a pull request from milestone/M<n> to main titled "M<n>: <name>", with the review summary in the body.
  3. Wait for CI to pass. If GitHub Actions is unavailable, run the full check suite yourself.
  4. Merge the pull request yourself with a merge commit, and leave it as the owner's record.
  5. Start the next milestone from the updated main only when it is within the authorized scope. After M4, wait for an explicit owner request.
  If this environment does not let you merge into main, stack each milestone branch on the previous one, leave every milestone pull request open, and note this in STATUS.md.
- M0, M3 and M4 (normally owner-review milestones) do not pause. Instead, before merging:
  - Spawn one more fresh reviewer, with the reviewer's settings, to audit the whole milestone diff against docs/SECURITY.md section 5 and AGENTS.md section 2.
  - Fix every blocking finding through new tasks.
  - Put an "Owner: read first" section at the top of docs/reviews/M<n>.md listing the security-relevant decisions and diffs.
- If an exit test fails, create fix tasks and run them. After two full attempts:
  - Record the failure in the milestone review and in STATUS.md.
  - Merge only if the remaining gap does not break anything in AGENTS.md section 2.
  - Record any outstanding follow-up in the current review and STATUS.md. Create later milestone tasks only when the owner authorizes that milestone.

## 4. When blocked
Never stop the whole build for one blocked item. Record the question in STATUS.md with what you tried. Then take the most reasonable reversible path, or park the task and continue with work that does not depend on it.

Stop entirely only if:
- continuing would break a rule in AGENTS.md section 2;
- a destructive operation on a remote system would be required;
- required credentials are missing and every remaining task needs them;
- spending on evaluations would exceed the limit in STATUS.md.

When you stop, leave STATUS.md complete and describe the blocker at the top of it.

## 5. Environment
- Credentials are in environment variables. Never print, log or commit them.
- In M0, check once whether Docker and local Supabase work, and record the answer in STATUS.md.
- Prefer local Supabase for all tests. If it is unavailable, run database tests against the remote test project through migrations only. Isolate each run, for example with transactions that roll back or a separate schema per run. Never reset, drop or truncate.
- Keep model spend low. Mock models in unit tests, and run live evaluations only at milestone reviews, within the limit in STATUS.md.
- If a model or effort level named in ORCHESTRATION.md is unavailable, use the closest one and record it under "Model substitutions".

## 6. Staying on track over a long run
- STATUS.md is your memory. Update it at every state change: task dispatched, reviewed, merged or blocked; milestone opened, reviewed or merged. Commit and push it each time so a new session can resume from it.
- Ask subagents only for the report formats in ORCHESTRATION.md section 5. Do not pull their full transcripts into your context.
- At the start of every milestone, re-read AGENTS.md section 2 and that milestone's section of ROADMAP.md.
- Do not implement feature tasks yourself. Do not create a CLAUDE.md. Do not add real investor records.
