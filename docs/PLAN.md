# RQ Lens: finish and prove

**Status:** draft for approval · written 2026-12-03 · deadline **2027-01-08**
**Baseline:** tag `v1.0` (commit `eb86d79`). v2 (dataset discovery) is dropped. New features are allowed (the "no new features" rule was removed on 2026-12-04 at the owner's request), but any change to what a benchmark measures, such as the chat agent for benchmark A, must be merged before that benchmark's final run, so the version measured is the version that ships.

The application needs proof: real-model numbers on held-out labels, an honest README, and something a reviewer can watch in two minutes. This plan finishes Phase 5 of `plan.md` (benchmarks A, C and D) and the showable parts of Phase 6.

## 1. Ground rules

1. **No invented or estimated numbers.** Every number in the README, the proof summary or the video comes from a report file in `evals/reports/`, written by one command, with the run date, models, commit, and the inputs' versions and checksums. If a run has not happened, the table says "not run".
2. **Labels come before outputs.** You label the RQ verdict pairs blind, before RQ Lens is run on them. Chat gold answers are checked by you before any real-model run is scored. Nobody tunes prompts or rules on the held-out sets; changes found during evaluation are bug fixes only, logged in section 7, and the affected benchmark is rerun from scratch.
3. **Every LLM call is cached** by a hash of the request (provider, model, messages, parameters). A rerun with the cache reproduces the reported numbers exactly and offline; `--no-cache` reruns live. The cache lives in the evaluation code, so v1 is not touched.
4. **Two models for every benchmark:** Google Gemini free tier (`gemini-3.7-flash`, hosted) and qwen3:8b on Ollama (local, `OLLAMA_CONTEXT_LENGTH=16384`). Both use the same prompts, the same temperature (0) and the same cache rules.
5. **Ask before changing v1 code.** Bug fixes that an evaluation uncovers are the exception; each one is listed in section 7 with the failing case, the fix and the commit.

## 2. The three benchmarks

| | C. RQ verdict agreement | A. Chat accuracy | D. Literature extraction |
|---|---|---|---|
| Size | **60** new pairs, held out (the 13 existing cases stay as development cases and are not reported as accuracy) | **120–150** questions (the 31 existing ones plus about 100 new) | **5–10** real open-access papers × 13 template columns (about 65–130 cells) |
| Labelled by | You, blind | Questions and gold SQL drafted by me; **every gold result checked by you** | You, from the PDFs |
| Data | The 9 development datasets, plus 2 new public datasets used **only** in the held-out set | The 9 development datasets | Papers under CC-BY or similar, recorded in a manifest |
| Measures | Verdict accuracy, confusion matrix, Cohen's kappa against your labels, mapping precision and recall | Execution-match accuracy by category; grounding rate, retries, latency, tokens | Cell accuracy, citation precision and recall, not-found accuracy, verified-quote rate |
| Uncertainty | 95% bootstrap confidence intervals on every headline number | same | same |
| Command | `python evals/run_eval.py rq --set heldout --provider gemini` | `python evals/run_eval.py qa --provider gemini` | `python evals/run_eval.py lit --set real --provider gemini` |

Each command also accepts `--provider ollama`. A wrapper script, `evals/run_all.py`, runs all six (3 benchmarks × 2 models) and rebuilds the README results table from the report files.

**Held-out pairs (C).** About a third are partial or not answerable, as in `plan.md`. For each pair you record the verdict, and the columns you would use for each part of the question (the expected mapping). The 2 new datasets make sure the rules are tested on data they were not written around. If someone else can label 20 of the pairs, inter-rater agreement is reported too (optional, but it makes the labels credible).

**Out of scope:** benchmark B (planted-issue detection) and the six experiments in `plan.md`, apart from the model comparison, which the two-model runs give for free. B needs no LLM and no labelling, so it can be added later if time allows.

## 3. Your labelling time, by week and in order

| Week | Task | Hours | Why this order |
|---|---|---|---|
| **1 · Dec 4–10** | **Write and label the 60 held-out RQ pairs** (question, verdict, expected columns). About 6 minutes each. | **~6 h** | Must be finished before RQ Lens runs on them, and it unblocks the first real numbers. |
| **1 · Dec 4–10** | Choose 6 open-access papers in your field and send me the links (I check the licences). | ~0.5 h | So the PDFs and the label template are ready for week 2. |
| **2 · Dec 11–17** | **Check the chat gold answers** (about 120–150): read the question, the gold SQL and its result, and mark it correct or fix it. About 2–3 minutes each. | **~5–6 h** | Chat runs cannot be scored until this is done. |
| **2–3 · Dec 11–20** | **Label the 6 papers** (13 cells each: value, key terms, supporting sentences). About 45–60 minutes per paper. | **~5 h** | Literature runs start Dec 21. |
| **3 · Dec 18–24** | Review the 30 categorised failures I prepare (error analysis), and approve or reject each proposed bug fix. | ~1.5 h | Fixes must land before the final runs. |
| **4 · Dec 25–31** | Record the 2-minute demo video from the script; read the proof summary and README. | ~2 h | |
| | **Total** | **~20 h** | Weeks 1 and 2 are the heaviest, at about 6 hours each. |

If time is short, cut in this order: papers from 6 down to 5, then chat questions from 150 down to 120. The 60 RQ pairs stay.

## 4. Schedule

### Week 1 · Dec 4–10 · Harness, held-out RQ labels, first real numbers

**Me:**
- Evaluation-only LLM cache: a caching HTTP transport passed to `LLMClient` (`evals/llm_cache.py`), with hit and miss counts in every report. The cache files are committed, so anyone can reproduce the numbers without an API key.
- `--provider gemini|ollama` and `--set` flags; a run manifest in every report (date, commit, models, dataset and label checksums, cache hit rate).
- Bootstrap confidence intervals in `evals/scoring.py`.
- A CI smoke eval: 15 chat questions with the oracle model on each push, so the harness itself never silently breaks.
- Add the 2 held-out datasets to `evals/datasets/` (versioned, with sources and licences in the manifest).
- Check Gemini free-tier quotas and Ollama with a 16k context, using one small run of each.
- Draft about 100 new chat questions with gold SQL, covering the `plan.md` categories (aggregates, filters, group-by, joins, time, percentages, statistical tests, ambiguous, unanswerable).

**You:** the 60 RQ pairs (~6 h); paper links.

**Done when:** your 60 labels are committed (`evals/rq_fit/heldout.v1.jsonl`, `reviewed: true`) · `rq --set heldout` runs with both models and writes reports · rerunning with the cache gives identical numbers · CI green.

### Week 2 · Dec 11–17 · Chat gold check, RQ results, literature setup

**Me:** run benchmark C with both models; error analysis of its failures; fix any bugs found (logged in section 7) and rerun; set up the real-paper pipeline (PDFs, manifest, label template).

**You:** check the chat gold answers (~5–6 h); start labelling papers.

**Done when:** every chat gold result is `reviewed: true` · benchmark C reports are final for both models · the paper manifest and the first labelled papers are committed.

### Week 3 · Dec 18–24 · Chat and literature runs, error analysis

**Me:** run benchmark A with both models (qwen3:8b runs overnight, at about 1–2 minutes per question); run benchmark D with both models; categorise 30 failures across the benchmarks; propose bug fixes; rerun what the fixes affect.

**You:** finish labelling papers by Dec 20; review the error analysis and the proposed fixes.

**Done when:** all six reports are final · `evals/run_all.py` rebuilds the results table from them · the error analysis is written (`evals/reports/error-analysis.md`).

### Week 4 · Dec 25–31 · Make it showable

- **README:** a results table with the real numbers, confidence intervals, run dates, models and honest caveats (development versus held-out, sample sizes, who labelled, the free-tier model's limits). The table is generated from the reports, so it cannot drift from them.
- **Fresh screenshots** of the sample project (RQ fit, insights, chat with "How this was computed", the literature reader), taken with a Playwright script so they can be retaken.
- **Demo video script** (`docs/demo-script.md`): 2 minutes, shot by shot, using the sample project, with only numbers that appear on screen.
- **One-page proof summary** (`docs/PROOF.md`): what RQ Lens is, the repo link, the key numbers with their dates and models, three screenshots, and how to reproduce them.
- **Deployment, time-boxed to one day (Dec 30):** try a free host (Oracle Cloud Always Free VM with the existing Compose stack; Hugging Face Spaces as an alternative). If it is not working by the end of that day, skip it, and the proof summary points to the video and the reproduction steps instead.

**Done when:** the README and the proof summary quote only numbers from the reports · the screenshots are current · the video script is ready to record · the deployment is either live or recorded as skipped.

### Jan 1–8 · Fixes only

No new work. Typos, broken links, a failing CI job, or a bug in what is already shipped. Jan 8 is the deadline, not a working day.

## 5. Risks

| Risk | Likelihood | Mitigation |
|---|---|---|
| Gemini free-tier quotas (daily caps, frequent 429s) stop a run partway | High | The cache makes runs resumable; spread runs over several days; the client already retries on 429/503 |
| qwen3:8b is slow or unreliable with tools | High | 16k context; overnight runs; report its results honestly, including failures, since that is a finding |
| Labelling takes longer than planned | Medium | Week 1 and 2 tasks come first; the cut order in section 3 |
| Evaluation finds bugs late | Medium | Benchmark C runs in week 2, so most bugs surface early; fixes only, each logged, then rerun |
| Overfitting: fixing the code to pass held-out cases | Medium | Only real bugs are fixed (wrong code, not wrong judgement); each fix is listed with its case so a reader can judge; prompts and verdict rules are not tuned on held-out data |
| Gold SQL I draft is wrong | Medium | You check every gold result before scoring (plan rule: never trust tool-written gold answers unchecked) |
| Paper licences | Low | Only CC-BY or similar; licence recorded per paper |
| Holiday weeks | High | Labelling is front-loaded into weeks 1–2; week 4 has no benchmark work |

## 6. Changes to v1 code

Feature work is listed here as it lands. So far: the **context-aware chat bubble** (2026-12-04; ask about a dataset, column, insight or research question from the page it is on; a question without an item reaches the agent exactly as before). The evaluation work itself (the cache, the provider flags, the confidence intervals and the new datasets) lives in `evals/`, `tests/` and `.github/workflows/`. If a benchmark needs a hook in v1 code that is not a bug fix, I will ask first.

## 7. Bug fixes found during evaluation

Each entry: date · benchmark and case · what was wrong · fix · commit · which reports were rerun.

*(none yet)*
