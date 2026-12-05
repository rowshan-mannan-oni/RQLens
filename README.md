# RQ Lens

**Know what your data can answer before you design the study.**

Documentation reviewed against the repository on **2026-10-07**.

RQ Lens is a companion for researchers working with a tabular dataset. Upload your data (CSV, Excel, SPSS, Stata or Parquet) and write your research questions. RQ Lens profiles every column, tells you whether each question is answerable with this data and why, ranks exploratory findings, and answers questions in plain language. Every number on screen comes from a logged SQL query you can open and rerun.

![RQ Fit page](docs/rq-fit.png)

![Literature table with the reader open at a cited sentence](docs/literature-reader.png)

## What it does

| Feature | How it works |
|---|---|
| **Data files** | CSV, Excel, SPSS (`.sav`, `.zsav`, `.por`), Stata (`.dta`) and Parquet. SPSS and Stata variable labels fill the data dictionary; fully labelled codes become their labels, and user-defined missing values ("9 = Refused") become missing, with a note. |
| **Compare and combine** | Compare column types, categories, missingness and possible links across datasets. Stack compatible files with a `source_file` column, or join two datasets on a key using a left or inner join. Combined datasets are profiled and can be used for research questions and insights. |
| **Profiling** | Pure SQL in DuckDB, with no AI involved. It finds types, missing values, distributions, outliers, correlations, missing-data patterns and join keys, plus rule-based warnings for placeholder codes such as `-999`, label leakage, unit changes and near-duplicate columns. |
| **Research-question fit** | An LLM parses each question and maps its constructs to columns. Guarded SQL checks then measure rows in scope, missing values, group sizes, outcome variation, time coverage and statistical power. **Fixed rules** give the verdict: answerable, partly answerable or not answerable. The LLM only writes the explanation, and every number in it must appear in a query result. Experiments are recognised too: a condition you set (a model configuration) is not looked for in the data, and an outcome your method produces (prediction error) is checked through what it is computed from. |
| **Research context** | In **Settings**, describe the study: its aim, type (data analysis, experiment, method evaluation), how the data is used (analysed directly, or as training and test data), the unit of analysis and what your terms mean. Research-question checks and chat read every question in that light. |
| **Insights** | Up to 20 analyses are planned from your questions and the profile, then run with a fixed statistics library (Spearman, Mann-Whitney U, Kruskal-Wallis, chi-square, trend). Results are corrected with Benjamini-Hochberg, ranked by relevance, effect size and support (not p-value), and re-tested within subgroups to catch confounding. |
| **Chat** | A bounded tool-using agent (schema, profiles, column search, read-only SQL, statistical tests, charts). Answers stream back with their queries, and an answer with a number not found in any tool result is rejected. |
| **Literature review** | Upload PDFs or a whole folder. Each paper is split into numbered sentences with their positions on the page, and the AI fills a review table (built-in templates or your own), citing sentence IDs with quotes. A check without AI verifies every quote and number against the cited sentence; failures are retried once, then marked *unverified*. Click a citation to open the PDF at that page with the sentence highlighted. Edits are never overwritten; exports to CSV, Excel, Markdown and BibTeX. |
| **Dataset report** | A Markdown or PDF report with an overview, data dictionary, quality warnings, question fit, top insights and limitations. It works as a draft of a paper's data section. |
| **Sharing and comments** | Share a project by email with viewers (read and comment) or editors (also change data, questions and tables). Comment threads on the project, each research question and each literature-table cell, with resolve. |
| **Reference libraries** | Import a BibTeX or RIS export from Zotero, Mendeley or EndNote: papers get exact metadata and citation keys, matched by DOI or title, including PDFs uploaded later. Scanned papers are read with OCR. |
| **AI model per project** | Each project owner chooses the AI provider in the project's **Settings** tab: OpenAI, Anthropic Claude, Google Gemini, Hugging Face, a local Ollama model, or any OpenAI-compatible service. Paste a key, test the connection (it lists the provider's models), and save. Keys are stored encrypted and never shown again. |
| **Usage and limits** | Every AI call and query is logged. The Usage page shows the tokens sent and received per project, model and API key (the project's own key, by its last four characters, or the server's), plus calls and latency (average and p95). Per-user limits cover projects, datasets, upload size and monthly AI calls. |

To try it without your own data, click **Try a sample project**. This loads the Palmer penguins data with three research questions, and works without an AI key.

## Architecture

### Technology stack

| Layer | Technologies |
|---|---|
| Web | Next.js 16 App Router, React 19, TypeScript 5, Tailwind CSS 4 |
| Charts, icons and PDF reader | Recharts, Lucide React, PDF.js |
| Authentication | Auth.js / NextAuth 5 beta, Google or GitHub OAuth; short-lived JWTs signed with JOSE |
| API | Python 3.12, FastAPI, Uvicorn, Pydantic 2 |
| Persistence and jobs | PostgreSQL 16, SQLAlchemy 2, psycopg 3, Alembic; Redis 7 and ARQ |
| Analysis | DuckDB, NumPy, SciPy, SQLGlot |
| AI | OpenAI Python SDK over a configurable OpenAI-compatible endpoint; optional embeddings for column retrieval |
| Documents | PyMuPDF, WeasyPrint, OpenPyXL, pyreadstat; optional RapidOCR and wordninja |
| Tooling | Docker Compose, pnpm, pytest, Ruff, mypy, ESLint, Prettier, pre-commit, GitHub Actions |

Dependency declarations are in [pyproject.toml](pyproject.toml) and [apps/web/package.json](apps/web/package.json).

```
Browser ── Next.js 16 (App Router, Auth.js) ──── signed 5-minute JWT ───┐
                                                                         ▼
             Redis ◀── enqueue ── FastAPI ──▶ Postgres (projects, profiles, RQs,
               │                     │          insights, chats, llm_calls, queries)
               ▼                     │
           arq worker                └──▶ DuckDB, one file per project,
  ingest → profile → describe                opened read-only by the SQL guard
  assess RQs · generate insights
               │
               └──▶ LLM (any OpenAI-compatible API; Gemini by default)
```

Design rules:

1. **The data stays in DuckDB.** The LLM sees the schema, profile statistics, a few masked sample values and query results, never the raw table. Personal data (emails, phone numbers, IP addresses) is detected and masked before any AI call.
2. **Generated SQL is guarded.** sqlglot allows one `SELECT` over the project's own tables. DuckDB runs read-only, with external access off, a memory limit and a 30-second timeout.
3. **Decisions are deterministic, words are generated.** Verdicts come from rules in `apps/api/rq/verdict.py` and statistics from `apps/api/stats/`. The LLM explains and rewords, and its text is checked against the numbers it was given. If the model fails, rule-based text is used, so a result is never lost.
4. **Everything is traced.** Each AI call (prompt version, tokens, provider and key, latency, errors) goes to `llm_calls`, and each query to `queries`, linked to the answer, verdict or insight it supports.

| Path | Contents |
|---|---|
| `apps/api/` | FastAPI app, arq worker, profiler, SQL guard, agent, RQ and insight pipelines, report builder |
| `apps/api/prompts/` | Versioned prompts (`rq_parse.v1.md` and others); the version is stored with each call |
| `apps/web/` | Next.js front end |
| `evals/` | Benchmarks, versioned datasets and the eval runner ([evals/README.md](evals/README.md)) |
| `tests/` | Unit and pipeline tests (pytest) |
| [`plan.md`](plan.md), [`PROGRESS.md`](PROGRESS.md), [`DECISIONS.md`](DECISIONS.md) | The plan, its status, and the reasoning behind the verdict and ranking rules |

## Run it locally

Start Docker Desktop (or Docker Engine) first. For the usual development setup, you need Docker Compose v2 and Node.js 24 with the pnpm version declared in `apps/web/package.json`. Python 3.12 is only needed on the host for backend checks or evaluation; the API and worker run in Docker.

### 1. Configure the environment

Copy `.env.example` to `.env` from the repository root. Keep an existing `.env` when restarting the app.

```powershell
# Windows PowerShell
Copy-Item .env.example .env
```

```sh
# macOS / Linux
cp .env.example .env
```

Set these values in `.env`:

| Variable | Purpose |
|---|---|
| `AUTH_SECRET` | Random secret for Auth.js sessions |
| `API_JWT_SECRET` | Separate random secret shared by the web app and API; add this variable to `.env` because the development example does not include it |
| `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET` | Google OAuth credentials, or use `AUTH_GITHUB_ID` and `AUTH_GITHUB_SECRET` instead |
| `LLM_API_KEY` | Optional. API key for the server's default AI model, used by projects without their own AI settings. You can leave it empty and set a model per project instead (see [Choose an AI model](#3-choose-an-ai-model)) |
| `LLM_BASE_URL`, `LLM_MODEL` | Optional provider endpoint and model for that default; defaults are defined in `apps/api/config.py` |
| `LLM_EMBEDDING_MODEL` | Optional embedding model for that default; set to an empty value to use word matching only |
| `LLM_ALLOW_PRIVATE_URLS` | Optional. Whether project AI settings may use local or private addresses such as Ollama. Default: allowed, except when `ENVIRONMENT=production` |

Generate each secret independently with `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`. Register the OAuth callback as `http://localhost:3000/api/auth/callback/google` or `http://localhost:3000/api/auth/callback/github`.

You don't need to put an AI key in `.env`: each project can have its own, set in the app (step 3).

Without an AI model, profiling, comparison, combination, template insights and the sample project's mapped question assessments still work. Chat, new question parsing and literature extraction need a working model. The sample project still requires sign-in.

### 2. Start the services

From the repository root:

```sh
docker compose up -d --build
```

This starts PostgreSQL, Redis, the API and the background worker. The API applies database migrations automatically. In a separate terminal, start the frontend:

```sh
cd apps/web
pnpm install --frozen-lockfile
pnpm dev
```

The frontend normally runs on the host because Docker Desktop on Windows does not forward file-change events reliably. To run the frontend in Docker too, use `docker compose --profile docker-web up -d --build` instead of starting `pnpm dev` on the host.

| Address | Purpose |
|---|---|
| http://localhost:3000 | App; sign in and choose **Try a sample project** |
| http://localhost:8000/docs | Interactive API documentation; project endpoints require authentication |
| http://localhost:8000/health/live | API process health |
| http://localhost:8000/health/ready | PostgreSQL and Redis readiness |

Check containers with `docker compose ps`. Inspect backend logs with `docker compose logs --tail=100 api worker`. Stop the host frontend with Ctrl+C and stop the containers with `docker compose down`; database volumes and local uploaded data are retained.

### 3. Choose an AI model

Open a project, go to the **Settings** tab, and under **AI model**:

1. Pick a provider.
2. Paste your API key (not needed for Ollama).
3. Click **Test connection**. It sends a one-word test message and lists the models your key can use.
4. Choose a model, optionally an embedding model, and click **Save**.

Chat, research-question checks and suggestions, insights, column descriptions and literature extraction then use that model. **Use the server default** removes the project's settings, and the project falls back to `LLM_*` from `.env`.

| Provider | API key | Where to get a key | Notes |
|---|---|---|---|
| OpenAI | Required | [platform.openai.com/api-keys](https://platform.openai.com/api-keys) | Embeddings available (`text-embedding-3-small`) |
| Anthropic (Claude) | Required | [console.anthropic.com/settings/keys](https://console.anthropic.com/settings/keys) | No embedding model; column search uses word matching |
| Google Gemini | Required | [aistudio.google.com/apikey](https://aistudio.google.com/apikey) | Has a free tier, which often answers "busy" (429); RQ Lens retries |
| Hugging Face | Required (access token) | [huggingface.co/settings/tokens](https://huggingface.co/settings/tokens) | Uses the Inference Providers router; enter a model ID such as `Qwen/Qwen3-8B` |
| Ollama (local) | Not needed | — | Free and private. Base URL `http://host.docker.internal:11434/v1` while the API runs in Docker, `http://localhost:11434/v1` when it runs on the host |
| Other OpenAI-compatible | Usually | The provider's site | Any service with an OpenAI-compatible chat API, such as Groq, OpenRouter, Mistral or LM Studio; enter its base URL |

Who can change it and how keys are kept:

- Only the project **owner** can view or change the AI settings. Editors and viewers see which model is in use, but never the key.
- Keys are encrypted with a key derived from `API_JWT_SECRET`. The page shows only the last four characters. If you change `API_JWT_SECRET`, saved keys can no longer be read, and owners must enter them again.
- Changing the provider or base URL without entering a new key removes the saved key, so a key is never sent to a different server than the one it was saved for.

For Ollama, pull a model first (`ollama pull qwen3:8b`). Ollama's default context window (4,096 tokens) is small for the chat agent; set `OLLAMA_CONTEXT_LENGTH=16384` (or `8192` on smaller GPUs) and restart Ollama. Small local models are slower and less reliable with tools than hosted ones.

### Development checks

The GitHub Actions workflow configures backend linting, formatting, typing and tests, plus frontend linting, formatting, typing and a production build.

For backend checks on Windows:

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -e ".[dev]"
.\.venv\Scripts\ruff.exe check .
.\.venv\Scripts\ruff.exe format --check .
.\.venv\Scripts\mypy.exe
.\.venv\Scripts\pytest.exe
```

On macOS / Linux:

```sh
python3.12 -m venv .venv
.venv/bin/pip install -e ".[dev]"
.venv/bin/ruff check .
.venv/bin/ruff format --check .
.venv/bin/mypy
.venv/bin/pytest
```

WeasyPrint PDF reports need native Pango libraries on the host; the API Dockerfile installs these for container use. Optional OCR dependencies are included in the `dev` extra and can also be installed with `pip install -e ".[ocr]"`.

For frontend checks, run `pnpm lint`, `pnpm format:check`, `pnpm typecheck` and `pnpm build` from `apps/web`.

For production deployment, follow [DEPLOY.md](DEPLOY.md) and `.env.prod.example`. The production Compose stack includes a migration job, health checks, OCR and optional Sentry support, and publishes only the web app.

## Evaluation

Install the backend development dependencies and activate the Python 3.12 virtual environment first. On macOS / Linux:

```sh
PYTHONPATH=apps:. python evals/run_eval.py qa         # chat accuracy (execution match against gold SQL)
PYTHONPATH=apps:. python evals/run_eval.py qa --smoke # 15-question smoke set
PYTHONPATH=apps:. python evals/run_eval.py rq         # RQ verdict agreement and mapping precision/recall
PYTHONPATH=apps:. python evals/run_eval.py insights   # insight generation across all datasets
PYTHONPATH=apps:. python evals/run_eval.py lit        # literature extraction with citations
```

On Windows PowerShell, set the module search path once, then run the same evaluator commands without the inline `PYTHONPATH=apps:.` prefix:

```powershell
$env:PYTHONPATH = "apps;."
.\.venv\Scripts\python.exe evals/run_eval.py qa --smoke
```

See [evals/README.md](evals/README.md) for provider configuration, oracle runs and scoring options.

There are 9 versioned development datasets: survey, software defects, time series, timestamps, a 75-column table, leakage and missingness cases, and a deliberately messy export.

### Results so far

These are previously reported development results, not fresh benchmark runs from this documentation update. See [PROGRESS.md](PROGRESS.md) for the testing history and remaining work.

| Benchmark | Result | Caveat |
|---|---|---|
| RQ verdicts with labelled mappings | 13 of 13 cases agree (4 of them unanswerable) | Development set. One rule was added after a disagreement, so this is not an unbiased accuracy. |
| Insights on all 9 datasets | 161 insights, all charted; **0** with a number that cannot be traced to a query | Template wording; the LLM rewording has not been run with a real model |
| Planted effects | A planted strong effect ranks first; 6 pure-noise pairs come out as "no clear evidence" after correction; a planted Simpson's paradox is caught | Unit tests |
| Chat accuracy (31 questions) | Harness passes 31 of 31 with a scripted model | **No real-model run yet.** The gold answers have not been checked by hand. |
| Literature extraction (benchmark D, 5 papers, 65 labelled cells) | Oracle self-test 100% on accuracy, citation precision and recall, and not-found accuracy, including both planted cases | Synthetic papers; **no real-model run yet**. Real papers still need collecting and labelling. |
| Tests | pytest unit and pipeline suite, plus a separate sharing API integration check | The sharing check needs a running API; collect the suite for the current test count. |

The real-model benchmarks (chat accuracy on 120 to 150 questions, planted-issue detection, verdict agreement on 60 hand-labelled pairs) are Phase 5 in [plan.md](plan.md). They need an API key with enough quota and hand-checked labels.

## Limitations

- **Observational data only.** RQ Lens flags causal wording and suggests confounders, but it cannot make an association causal.
- **One table per question.** Feasibility checks and insights work within one table; multi-table questions need a combined dataset first (the Combine feature).
- **Placeholder codes are flagged, not replaced.** Values such as `-999` cannot be told apart from real values without a data dictionary. Upload one to resolve them. A real category spelled `None` is also treated as missing.
- **Candidate keys are single columns.** Composite keys are not detected.
- **Old Excel files.** `.xls` is not read; save it as `.xlsx`. Only the first sheet with data is loaded.
- **The AI steps depend on the model.** Parsing questions, mapping them to columns, and chat quality vary with the model, and have not yet been benchmarked against a real model.
- **No money amounts.** The Usage page counts tokens, not dollars, because prices differ by provider, model and plan. Check your provider's own billing page for what the tokens cost. The monthly limit counts AI calls.
- **Sharing has no notifications.** Owners share by email as viewer or editor, but no email is sent; send the project link yourself. Comments do not notify anyone either.
- **OCR is approximate.** Scanned pages are read with OCR (a few seconds per page, at most 60 pages), which can misread characters; check quotes from OCR'd pages. Equations are skipped, and tables are cited by their caption.
- **Paper metadata is heuristic** unless you import a BibTeX or RIS file. Title and authors come from the first page's layout; correct them when the parser gets them wrong (they are editable).
