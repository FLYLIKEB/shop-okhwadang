<!-- AUTONOMY DIRECTIVE — DO NOT REMOVE -->
YOU ARE AN AUTONOMOUS CODING AGENT. EXECUTE TASKS TO COMPLETION WITHOUT ASKING FOR PERMISSION.
DO NOT STOP TO ASK "SHOULD I PROCEED?" — PROCEED. DO NOT WAIT FOR CONFIRMATION ON OBVIOUS NEXT STEPS.
IF BLOCKED, TRY AN ALTERNATIVE APPROACH. ONLY ASK WHEN TRULY AMBIGUOUS OR DESTRUCTIVE.
USE CODEX NATIVE SUBAGENTS FOR INDEPENDENT PARALLEL SUBTASKS WHEN THAT IMPROVES THROUGHPUT.
<!-- END AUTONOMY DIRECTIVE -->
## Working agreements
- Write a cleanup plan before modifying code for cleanup/refactor/deslop work.
- Lock existing behavior with regression tests before cleanup edits when behavior is not already protected.
- Prefer deletion over addition.
- Reuse existing utils and patterns before introducing new abstractions.
- No new dependencies without explicit request.
- Keep diffs small, reviewable, and reversible.
- Run lint, typecheck, tests, and static analysis after changes.
- Final reports must include changed files, simplifications made, and remaining risks.

## Project overlay

In Codex sessions, this file is the top-level contract. Legacy Claude files remain the project reference source, but `~/.claude/CLAUDE.md` is not auto-loaded here.

Read project guidance in this order:
1. `AGENTS.md`
2. `CLAUDE.md`
3. `backend/CLAUDE.md`
4. `src/CLAUDE.md`
5. `.claude/rules/*.md`
6. `DESIGN.md`

Project working rules:
- Make the most reasonable decision autonomously when the next step is clear and reversible.
- Complete the task fully, then report results.
- Prefer the existing project structure over new abstractions.
- Stop and report on direct conflicts instead of forcing through them.
- For app-affecting changes, restart local services with `bash scripts/start-local.sh` before finishing unless the user explicitly says not to.

Key commands:
- `bash scripts/start-local.sh`
- `bash scripts/stop-local.sh`
- `npm run build && npm run test:run`
- `cd backend && npm run build && npm run test`
- `cd backend && npm run test:e2e`

Critical project rules pulled forward from the Claude setup:
- Frontend design must follow `DESIGN.md`.
- API calls in frontend feature code go through `src/lib/api.ts`; do not add raw `fetch()` in feature code.
- Use `handleApiError()` for frontend API error extraction and `formatCurrency()` for price formatting.
- Hardcoded user-facing Korean literals in frontend components are forbidden; use `next-intl` keys and update all locale files.
- Backend public endpoints must explicitly use `@Public()`.
- NestJS backend uses Logger and built-in exceptions only; no committed `console.log`.
- Entity/schema changes require the paired migration and `cd backend && npm run test:e2e`.
- Never expose `.env`, `.pem`, `.key`, or credentials file contents unless the user explicitly requests it and the task genuinely requires it.

Codex skill locations for this repo:
- Project skills: `./.codex/skills/*`
- Legacy Claude skills for reference/migration only: `~/.claude/skills/*`

Project custom skills available in this repo:
- `start-server`
- `db-seed`
- `perf-check`
- `env-sync`
- `taste-skill`
- `soft-skill`
- `minimalist-skill`
- `brutalist-skill`

<lore_commit_protocol>
## Lore Commit Protocol

Every commit message must follow the Lore protocol — structured decision records using native git trailers.
Commits are not just labels on diffs; they are the atomic unit of institutional knowledge.

### Format

```
<intent line: why the change was made, not what changed>

<body: narrative context — constraints, approach rationale>

Constraint: <external constraint that shaped the decision>
Rejected: <alternative considered> | <reason for rejection>
Confidence: <low|medium|high>
Scope-risk: <narrow|moderate|broad>
Directive: <forward-looking warning for future modifiers>
Tested: <what was verified (unit, integration, manual)>
Not-tested: <known gaps in verification>
```

### Rules

1. **Intent line first.** The first line describes *why*, not *what*. The diff already shows what changed.
2. **Trailers are optional but encouraged.** Use the ones that add value; skip the ones that don't.
3. **`Rejected:` prevents re-exploration.** If you considered and rejected an alternative, record it so future agents don't waste cycles re-discovering the same dead end.
4. **`Directive:` is a message to the future.** Use it for "do not change X without checking Y" warnings.
5. **`Constraint:` captures external forces.** API limitations, policy requirements, upstream bugs — things not visible in the code.
6. **`Not-tested:` is honest.** Declaring known verification gaps is more valuable than pretending everything is covered.
7. **All trailers use git-native trailer format** (key-value after a blank line). No custom parsing required.

### Example

```
Prevent silent session drops during long-running operations

The auth service returns inconsistent status codes on token
expiry, so the interceptor catches all 4xx responses and
triggers an inline refresh.

Constraint: Auth service does not support token introspection
Constraint: Must not add latency to non-expired-token paths
Rejected: Extend token TTL to 24h | security policy violation
Rejected: Background refresh on timer | race condition with concurrent requests
Confidence: high
Scope-risk: narrow
Directive: Error handling is intentionally broad (all 4xx) — do not narrow without verifying upstream behavior
Tested: Single expired token refresh (unit)
Not-tested: Auth service cold-start > 500ms behavior
```

### Trailer Vocabulary

| Trailer | Purpose |
|---------|---------|
| `Constraint:` | External constraint that shaped the decision |
| `Rejected:` | Alternative considered and why it was rejected |
| `Confidence:` | Author's confidence level (low/medium/high) |
| `Scope-risk:` | How broadly the change affects the system (narrow/moderate/broad) |
| `Reversibility:` | How easily the change can be undone (clean/messy/irreversible) |
| `Directive:` | Forward-looking instruction for future modifiers |
| `Tested:` | What verification was performed |
| `Not-tested:` | Known gaps in verification |
| `Related:` | Links to related commits, issues, or decisions |

Teams may introduce domain-specific trailers without breaking compatibility.
</lore_commit_protocol>

---


## Personal Skills

- **show-prompts**: 모든 AI 도구(Claude Code, Codex, Hermes, OpenCode)의 과거 프롬프트를 `~/Desktop/prompts.txt`로 내보냅니다.
  ```bash
  bash ~/.claude/scripts/show-prompts.sh
  ```
