# Decisions

One line per design choice and the reason, as suggested in plan.md section 13. Newest sections are at the bottom.

## Phase 2: chat

- The chat agent finishes with `final_answer` and a kind (`answer`, `clarification`, `cannot_answer`), so behaviour on ambiguous or unanswerable questions can be scored.
- Grounding accepts rounding to the precision written, percentages of shares, scale words (million) and scientific notation. Whole numbers 0 to 10 are exempt, because they usually count things in the sentence.
- Wide tables (more than 50 columns) show only column names in the prompt, plus the 15 columns most relevant to the question. Relevance combines embedding similarity with word overlap, because embeddings miss exact codes like `q17` and words miss synonyms.
- The chat benchmark scores by execution match, not by text, because answers can be phrased in many ways but their numbers come from a query result.

## Phase 3: research-question fit

### Pipeline

- Each research question passes through four steps:
  1. **Parse** (LLM): question type, constructs, population and time scope.
  2. **Map** (LLM): each construct to columns.
  3. **Measure** (SQL only): the feasibility checks.
  4. **Verdict** (rules only), then **explain** (LLM).

  The verdict never comes from the model, so the same measurements always give the same verdict, and the rules can be unit-tested and compared with an LLM-only verdict (experiment 5).
- The LLM writes the explanation, suggested method, threats and rewording from the rule results. Its numbers must pass the grounding check against the measurements.
- A construct maps to a SQL expression, not only to a column. A derivable construct ("age at diagnosis") becomes an expression such as `diagnosis_year - birth_year`. Every expression runs through the SQL guard inside a full SELECT before use.
- The population and time filters are SQL conditions written by the mapper and checked by the guard the same way. Users can edit them.
- User edits to a mapping are kept until the question text changes. Re-assessing after an edit skips the parse and map steps.
- v1 runs the checks on one table: the table of the outcome construct. Constructs mapped to other tables raise a warning instead of a join. Joins are a later improvement.

### Construct roles

- `dependent`: the outcome, or the thing being described.
- `independent`: the explanatory or grouping variable.
- `covariate`: a control or context variable.

Dependent and independent constructs are **core**. A gap in a core construct makes the question not answerable; a gap in a covariate only makes it partial.

### Verdict rules (draft for review)

The verdict is the worst level among the rules that fire:

- any `fail` gives **not_answerable**;
- otherwise any `warn` gives **partial**;
- otherwise **answerable**.

| Rule | Level | Fires when |
|---|---|---|
| `core_gap` | fail | A dependent or independent construct has no column (or its mapping was rejected) |
| `no_rows_in_scope` | fail | No rows remain after the population and time filters |
| `too_few_complete` | fail | Fewer than 10 rows in scope have every mapped column present |
| `outcome_constant` | fail | The outcome has at most 1 distinct value in scope |
| `too_few_groups` | fail | A comparison needs groups but fewer than 2 groups have at least 5 complete rows |
| `no_time_overlap` | fail | The requested period does not overlap the data's dates at all |
| `covariate_gap` | warn | A covariate has no column |
| `proxy_only` | warn | A core construct is mapped only through a proxy |
| `small_sample` | warn | Fewer than 30 complete rows |
| `high_missing` | warn | A mapped column is missing in more than 30% of rows in scope |
| `small_group` | warn | The smallest group has fewer than 20 complete rows |
| `unbalanced_groups` | warn | The largest group is more than 10 times the smallest |
| `outcome_near_constant` | warn | One outcome value covers 95% or more of the rows in scope |
| `group_constant_outcome` | warn | The outcome never varies within one group, a sign it is not recorded for that group (for example, cash tips in taxi data) |
| `partial_time_coverage` | warn | The data covers less than 80% of the requested period |
| `low_power` | warn | The smallest detectable effect at α = 0.05 and 80% power is large: Cohen's d above 0.8 for two groups, r above 0.5 for a correlation, or a margin of error above 0.1 (for a proportion) for a descriptive question |
| `causal_claim` | warn | The question is causal: observational data supports association only |
| `multi_table` | warn | Constructs are mapped to more than one table (v1 checks one table) |
| `confounders` | info | Columns associated with both the outcome and the explanatory variable (from the profile), listed as possible confounders |

Notes on the rules:

- **Power.** The minimum detectable effect uses the normal approximation:
  - two groups: d = (z₀.₉₇₅ + z₀.₈) × √(1/n₁ + 1/n₂), using the two smallest groups when there are more than two;
  - correlation: r = tanh((z₀.₉₇₅ + z₀.₈) / √(n − 3));
  - descriptive: margin = 1.96 × √(0.25 / n).

  It is a rough check and is labelled as one.
- **Causal questions are at most partial.** No check can rule out confounding in observational data, so a causal question is never "answerable" as worded. The rewording suggests the associational version.
- **Thresholds** (10, 30, 30%, 5, 20, 10×, 95%, 80%, 0.8, 0.5, 0.1) are conventional starting points, not tuned values. Benchmark C (60 hand-labelled pairs) is where they get checked.

### Changes after the first benchmark run

- `group_constant_outcome` was added after `taxis-tip-payment` disagreed with its label: every cash trip had a tip of 0 because cash tips are not recorded. The rule generalises (an outcome that never varies within a group is usually missing for that group). Because it was added after seeing that case, the 13 development cases are no longer an unbiased test of the rules. Report agreement only on cases labelled after this change.

### Mapping and checks

- A numeric explanatory column with at most 20 distinct values counts as groups only for comparative questions. Otherwise it is treated as a correlation. The profiler already types low-cardinality integers such as `pclass` as categorical.
- Each check is a separate small query rather than one large query, so each piece of evidence links to exactly the query that produced it.

### Research context and experiments (rules.v2, prompts v2)

v1 assumed every question is answered by analysing values the data records. Questions such as "does estimation improve when each project keeps its own prediction head instead of federating it?" broke that: the condition compared is something the researcher chooses, and accuracy comes out of running a model on the data. v1 looked for both as columns, called story points a proxy for accuracy, and suggested propensity scores. Three changes fix this:

- **Research brief.** A project can store an aim, a study type, how the data is used (analysed directly, or as input to the researcher's method), a unit of analysis and definitions of terms. Parse, map, explain, suggest and the chat agent all see it with the topic. The insight planner does not: it plans tests between columns, and the topic is enough there.
- **Design.** The parse labels each question `observational` or `experiment` (the researcher sets the independent variable and uses the data to run the comparison).
- **How each construct is obtained.** Each construct has a `source`:
  - `data`: looked up in the dataset, as before;
  - `design`: set by the researcher, never a column and never a gap;
  - `produced`: comes out of the researcher's method, computed from its `inputs` (other constructs of the question).

  A produced construct is available when every input is available, followed down the chain (error ← predictions ← issue text), so an indirect relationship is checked rather than trusted. A new role, `input`, covers data the method needs that is neither outcome nor condition (labels, features, the unit records are split by). Inputs are core: a missing input makes the question not answerable.

Rule changes for experiments:

| Rule | Level | Fires when |
|---|---|---|
| `set_by_design` | info | A construct is set by the experiment (stated, so the reader sees it was not looked for) |
| `produced` | info | A construct comes from the method; names what it is computed from |
| `produced_gap` | fail | Something a produced construct is computed from is not in the data |
| `no_experiment_data` | fail | An experiment names nothing it needs from the data, or none of it is found. The tables that split the records do not count: some values must be checked |
| `controlled_comparison` | info | Replaces `causal_claim` for experiments: the researcher sets the condition, so a controlled comparison can support claims about its effect, for this data |

- In an experiment, the groups check uses the construct the records must be split by (`splits_data`: per project, per site), not the explanatory variable, and the outcome checks use the values the produced outcome is computed from (the recorded story points).
- `low_power` and `confounders` are skipped for experiments: power depends on runs (seeds, folds), not rows, and nothing in the data confounds a condition the researcher sets.
- **One table per unit.** Data often comes as one table per project with the same columns and no project column. When a construct that splits the records has no column and other tables have exactly the same columns, it is mapped to the tables themselves (match `tables`), and the groups check counts complete rows per table in one `UNION ALL` query. The other checks still run on the first table only, as in v1.
- Old parses and mappings load unchanged: every new field has the v1 behaviour as its default (`observational`, `data`). "Map again" now re-reads the question too, so a changed brief takes effect.
- Checked on a real project (19 tables of story points, `gpt-4.1-mini`), this question went from "not answerable: no column for the prediction head" to "partly answerable". It found the chain, the 19 projects as groups and their imbalance, and suggested a paired comparison over projects. It worked without a brief, but less reliably: the brief made the parse list what the experiment needs from the data. One question on one project is a check, not an evaluation.

## Phase 4: insights

- **Planning.** Analyses come from three sources, in this priority order: research-question mappings (outcome against each explanatory variable, with the question's population filter), then the LLM's ideas (optional, at most 8), then the profile's strongest associations. At most 20 analyses run. Without an LLM, insights still work: the plan comes from rules and statements use templates.
- **Specs are data, not code:** a table, two columns, a test from the fixed library and an optional SQL filter. Each spec is checked against column kinds (for example, Mann-Whitney needs a numeric column and a 2-value group column) and the filter passes the SQL guard.
- **Columns that are never analysed:** identifiers, constants, free text, personal data, and complete integer columns with a unique value in every row (row numbers in CSV exports). An analysis of a row number only reflects how the file was sorted, as messy_survey's `Respondent #` showed.
- **Integer columns with 6 or more values** are treated as ordered numbers (Spearman), not as groups, even when the profiler types them categorical (bug counts). Fewer values (`pclass`) are groups.
- **Profile pairs left out:** category pairs with Cramér's V ≥ 0.9, because one usually recodes the other (`who` and `sex`); any pair at 0.98 or more (near-duplicates). Strong numeric correlations are kept (flights' year and passengers, rho 0.95, is a real trend). Columns at 0.95 or more count as one column when removing duplicate analyses (`pclass` and `class`).
- **Multiple testing.** Benjamini-Hochberg runs over every test in a run; both raw and adjusted p-values are stored and shown.
- **Ranking (draft for review):** score = 0.4 × relevance + 0.4 × effect + 0.2 × support, halved when the adjusted p ≥ 0.05.
  - Relevance: 1 for an analysis of a research question, 0.6 when a column is mapped to some question, 0.5 for the LLM's ideas, 0.3 for profile pairs.
  - Effect: |effect| on a 0-to-1 scale, using √ε² for Kruskal-Wallis.
  - Support: log10(n) / 3, capped at 1.

  The p-value never ranks a result on its own: a tiny p with a negligible effect is labelled "significant but negligible".
- **Status:** finding (adjusted p < 0.05 and at least a small effect), weak (significant but negligible), or no evidence.
- **Confounder check** for the top 5 findings: grouping columns with 2 to 6 values, associated (≥ 0.1) with both analysed columns, at most 2 per finding. The same test is re-run in each subgroup with 30 or more rows, and at least 2 such subgroups are needed.
  - **reverses:** opposite sign with |effect| ≥ 0.1 in some subgroup (signed measures only);
  - **weakens:** the row-weighted mean |effect| within subgroups is under half the overall |effect|;
  - **holds:** otherwise.

  A planted Simpson's paradox is caught in the tests.
- **Statements.** A template statement uses only the test's own numbers, so it always passes the grounding check. An LLM rewrite replaces it only if the rewrite passes the check against that insight's result.
- **Caveats on every card:** the exploratory label, sampling, the population filter, confounder results, placeholder codes such as -999 that were included, and "association, not cause".
- **Data-quality insights** reuse the Phase 3 rule results (missing outcome, small or one-value groups) for each research question, with the query that measured them.
- **Known limitation:** a column computed from another (titanic's `alone` from `sibsp` and `parch`, or `who` from age) can't be detected in general, so such pairs can still rank high.

## Phase 7: literature review

- **PDF reading.** PyMuPDF reads every character with its position. Running headers and footers are lines in the top or bottom 9% of the page that repeat (digits ignored) on at least half the pages, plus lone page numbers; rotated text (the arXiv margin stamp) is dropped. On two-column pages, full-width blocks split the page into bands, and each band is read left column, then right column. Hyphenated line breaks are joined. PyMuPDF is AGPL-licensed: running RQ Lens as a public service means publishing its source, which this repository does.
- **Passages** are sentences, never across pages (`P3-S12` = page 3, 12th passage). A paragraph that continues into the next block or column stays one sentence. A sentence cut by a page break becomes two passages; the citation check joins adjacent cited passages, so a quote across the break still verifies. Captions (`Table 2: ...`) are one passage. Each reference-list entry is one passage, kept for display but never sent to the model or cited.
- **Sections** come from heading words (Abstract, Methods, Threats to Validity, ...) with optional numbering, on short lines that are bold, larger than body text, or under 30 characters; also "Abstract—" at the start of a paragraph.
- **Scanned PDFs**: fewer than 40 extractable characters per page means no text layer; the paper is marked "needs OCR" and nothing is cited from it.
- **Metadata first.** Title, authors and year come from the parsed PDF (PDF metadata when it looks real, otherwise the first page: the largest font is the title, name-shaped lines below it are authors), cited to the first-page passage that contains them. The model is only asked when the parser found nothing. Corrections by the user are kept when the paper is read again.
- **One model call per paper**, with every column and every citable passage. Papers longer than 60,000 characters (about 15,000 tokens) send instead the abstract, the conclusion, and the 12 passages most relevant to each column (word overlap with the column's label and instructions, section headings weighted ×3, plus embedding similarity when available).
- **Citation check, no LLM.** A citation is a passage ID and a quote. Unknown IDs are dropped. The quote must appear in the passage after normalising case, whitespace, quote marks, dashes and hyphens (exact), or match a window of the passage with similarity ≥ 0.9 (fuzzy, for small extraction differences); quotes under 20 characters must match exactly. Every number in the value must appear in a cited passage (the chat grounding rules). A category value must be one of the options. A found value needs at least one citation.
- **Retry once, then label.** Cells that fail are sent back once with the problems listed. If the second answer passes, or is "not found", it replaces the first; otherwise the first answer is kept and marked **unverified**, with the problems shown. Nothing is silently dropped.
- **"Not found" is a correct answer.** The prompt says so, column instructions for limitations and future work say so, and the benchmark scores it.
- **User edits win.** An edited cell keeps the user's value on every re-run; the AI's newest answer is stored beside it (`ai_json`) and can be restored. A table copies its template's columns, so editing a template later does not change existing tables.
- **Papers related to a research question** are found without an LLM: the question's content words (and its parsed constructs) are matched, plural-folded, against the topic cells of each paper (problem, questions, approach, findings, results). A paper relates when it shares at least 2 terms, or 30% of the question's terms. The matching cells are shown, so each link points at cited sentences. This is coarse by design; an LLM ranking is a possible later step.

## Practical additions (after Phase 7)

- **Data formats.** Excel (first sheet with data, header from the first non-empty row, Excel error values as missing), SPSS, Stata and Parquet are read into DuckDB and then go through the same naming and re-typing step as CSV. SPSS/Stata variable labels become descriptions with source "dictionary", so the AI does not overwrite them. A variable whose present values all have value labels is stored as its labels; one with only some labelled (a 1-5 scale with labelled ends) keeps its numbers, with the labels in its description. SPSS user-defined missing values are set to missing and reported, because analysing "9 = Refused" as a number is the classic mistake. `.xls` is refused with a message: reading it needs another library for a format Excel itself has replaced.
- **OCR** uses RapidOCR (Apache-2.0, models inside the pip package, CPU only), not Tesseract, so no system package is needed. Only pages without a text layer are OCR'd, at 300 dpi (fewer run-together words than 200 dpi, and not slower), at most 60 per paper. OCR lines become the parser's lines, with character boxes spread evenly along each line, and go through the same pipeline. Long runs of letters are split into words with wordninja, and a missing space after a full stop is restored; headings are recognised by their words because OCR gives no font weight. The paper says which pages were OCR'd.
- **Reference files.** BibTeX and RIS are parsed without a library (LaTeX accents converted). An entry matches a paper by DOI, then by title similarity ≥ 0.92 after removing case, accents and punctuation. Entry metadata overrides what the parser guessed (source "reference"), but never a field the user corrected. Unmatched entries are kept and matched when a PDF is read, so importing the library first and uploading PDFs later works.
- **Sharing.** Roles: owner (everything), editor (change data, questions, tables; run the AI), viewer (read and comment). Reads need any role, writes need editor, sharing and deleting the project need the owner; non-members get 404, as before. Membership is by email, linked to the account on first sign-in. There is no email service, so the owner sends the link. AI run by editors counts against the owner's monthly budget, since limits are per owner. The web app hides edit controls from viewers (a `data-edit` attribute and one CSS rule); the API enforces the rules regardless.
- **Comments** attach to the project, a research question, a literature-table cell, an insight or a paper, and are checked to belong to the project. Authors edit and delete their own; authors, editors and the owner resolve. Comments of someone who leaves are kept.
