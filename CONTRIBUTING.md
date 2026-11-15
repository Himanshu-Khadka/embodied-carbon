# Working on Carbon Ledger

## Flow

1. Branch from `main` (`git switch -c short-name`).
2. Make one change per pull request. Small PRs get reviewed; big ones get skimmed.
3. Run the checks below before pushing. CI runs them again and must be green before merging.
4. Open a PR with a few bullets: what changed, how you checked it.

## Checks

```sh
# engine (repo root)
uv run ruff check src tests scripts
uv run pytest -q                     # add data/raw sets to run the full regression

# web
cd web
npm run lint
npm run typecheck
npm test
```

## Rules of the code

- **Secrets** go in environment variables only. Never commit a key, password, token or `.env` file.
- **Every uploaded PDF must show an overall result.** Missing data becomes a labelled assumption or a gap,
  never a crash and never a silent guess.
- **Numbers are traced.** A new quantity carries its sheet, page and method; a new factor carries its EPD,
  module, region and expiry in `data/factors/`.
- **Engine changes that move results** bump `VERSION` in `src/embodied_carbon/report.py` (it keys the cache).
- **Database changes** are new numbered entries at the end of `web/db/migrations.mjs`. Never edit a migration that has shipped.
- **UI** follows `web/DESIGN.md`: report style, little text, no gradients or emoji, desktop only.

## Commits

Short, plain messages in the imperative: "Add password reset", "Fix pile count on S201".
