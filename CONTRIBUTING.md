# Contributing

Thanks for your interest in `job-hunter` / Scout.

## Ground rules

1. **Determinism boundary** — the LLM handles language & orchestration; code handles facts &
   side-effects. Don't move scoring, filtering, or the status machine into the model.
2. **Never commit secrets or personal data.** Real configs, cookies, resume, and caches are
   gitignored; only `*.example.*` files are tracked. Review `git status` before committing — avoid
   `git add -A`.
3. **Run `npm test`** before opening a PR. Keep it green.
4. **Node ≥ 22.6** (uses `--experimental-strip-types`).

## Adding an agent tool

Edit `tools/registry.js` — each tool needs:

- `effect` (`read` | `write` | `destructive`)
- `description`, `input` (e.g. `{ variant: "string", limit: "number?" }`)
- `buildArgs(input) → { script, args }` (spawn an existing `--json` CLI), **or** `execute(input)`
- a unit test in `scripts/_platform.test.js` (shape + arg mapping)

If a target command lacks `--json`, add it first (see `scripts/shortlist.ts` for the pattern:
build the result object, print one JSON doc to stdout, route human logs to stderr).

## Style

- Keep scripts thin; put reusable logic in `scripts/_*.js` and unit-test it.
- Chinese is fine in user-facing docs/strings; keep code identifiers English.
