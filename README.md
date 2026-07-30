# llm-document-extraction

Structured data extraction from documents with Claude — and, more to the point,
**a harness that measures whether the extraction is actually correct.**

The extraction half is the easy half. Any competent engineer can prompt a model
for JSON. The part that decides whether the system is shippable is knowing your
accuracy, per format, and knowing when a prompt change made it worse. That's
what this repo is built around.

The working domain is **group health insurance renewal letters**: every carrier
formats their rate tables differently, the same concept appears under a dozen
different labels, and a single wrong number quietly misprices a client's
coverage for a year. It's a good stress test because "looks right" and "is
right" are very far apart.

```bash
npm install
npm test              # 80 tests, no API key needed
npm run typecheck
npm run benchmark     # needs ANTHROPIC_API_KEY; costs a few cents
```

---

## The idea

An LLM extracting structured data is a **probabilistic producer of a strict
contract**. Everything here follows from taking that seriously:

| Stage | What enforces correctness |
|---|---|
| Request | Large, byte-stable system prompt in a cached block |
| Response | Fence-stripping, then `JSON.parse` |
| Shape | Zod schema — parse, don't validate-and-hope |
| Normalization | Carrier labels folded to canonical tiers, raw text retained |
| Plausibility | Deterministic heuristics that flag, never silently correct |
| Accuracy | Cell-level scoring against hand-written ground truth |

Each stage has its own failure mode and its own typed error. `parse_failed`
(truncated output → raise `max_tokens`), `schema_failed` (well-formed JSON of
the wrong shape → prompt problem), and `api_failed` (retryable) are three
different bugs, and collapsing them into one `catch` loses the diagnosis.

## Why cell-level scoring

The benchmark's unit is one **rate cell** — a `(plan × tier × amount)` tuple —
not the document.

Document-level scoring is uselessly coarse. A letter with forty cells and one
wrong number scores 0%, identically to one that failed completely, so it can't
distinguish an improvement from a rewrite. Cell-level scoring makes a prompt
change's effect legible.

It also separates four outcomes that a single number would hide:

```
match      keys align, amounts equal           correct
mismatch   keys align, amounts differ          WRONG NUMBER — the dangerous one
missing    in ground truth, not in output      dropped a row
extra      in output, not in ground truth      hallucinated a row
```

A **mismatch is far worse than a missing**. A dropped row is visibly absent
downstream; a wrong number looks exactly like a right one. And accuracy is
measured against ground-truth cells, so hallucinated extras can never inflate
the score — they're reported separately and earn no credit.

Sample output:

```
case                          cells  ok  wrong  missed  extra  accuracy  cost     ms
----------------------------  -----  --  -----  ------  -----  --------  -------  ----
synthetic-standard-table          8   8      0       0      0    100.0%  $0.0089  4210
synthetic-current-vs-renewal     12  11      1       0      0     91.7%  $0.0134  5980

Overall accuracy: 95.0%
Wrong values:     1
Total cost:       $0.0223
```

Every run records the model and the prompt version alongside the score, so an
accuracy number is always attributable to a specific prompt. Without that you
can't tell a prompt regression from model drift.

## Notes on a few decisions

**Amounts are integer cents, never floats.** A rate table that round-trips
through binary floating point will disagree with the carrier's PDF by a penny
often enough to matter. The schema rejects non-integers, and the comparison is
exact equality — there's no tolerance to tune, because "close enough" on a rate
table is just wrong.

**Two similarity measures for plan names, not one.** Levenshtein catches
spelling drift (`Choise 1500` / `Choice 1500`); Jaccard catches token reordering
and prefix swaps (`BCBS Choice 1500 PPO` / `Choice 1500`). Either alone produces
false negatives on real carrier data. They're combined with `max`, not mean —
the two detect different failures, so a strong signal from either is real
evidence, and averaging lets one measure's blind spot drag down the other's
correct answer.

**Per-carrier notes are a second cached block, not concatenated into the
first.** Prompt caching is a prefix match. One combined block would give every
carrier a distinct prefix and a permanent cache miss; splitting them keeps the
shared prefix byte-identical and cached.

**Confidence heuristics only ever downgrade.** The model reports its own
confidence, but self-reported confidence isn't calibrated — a cleanly-printed
table produces a clean, confident, occasionally wrong number. Two deterministic
checks catch what the model is blind to: a rate below a plausible monthly
floor, and a dependent tier priced at an implausible multiple of the
employee-only rate. Neither rewrites an amount. A flagged cell goes to human
review; it doesn't get silently "corrected" into something that looks
trustworthy.

**The benchmark runs sequentially.** Concurrent runs race the prompt cache — the
first request is still writing the cached prefix while the others start, so they
all pay full input price and the measured cost is wrong. On a suite this size,
accurate telemetry is worth the wall-clock.

**Never generate ground truth from the extractor's own output.** The benchmark
would then measure how faithfully the model reproduces its own mistakes, and
every systematic error would be ratified as correct. Ground truth is written by
hand, and parsed through the same schema as model output so a drifted fixture
fails loudly at load rather than quietly scoring against a shape nothing can
match.

## Layout

```
src/
├── llm/client.ts          Model constants, pricing, cost telemetry, cache helpers
├── extract/
│   ├── schema.ts          Zod contract + carrier-label normalization
│   ├── prompt.ts          Versioned system prompt
│   ├── extract.ts         The pipeline: request → parse → validate → flag
│   └── confidence.ts      Deterministic plausibility heuristics
├── match/                 Levenshtein + Jaccard plan-name similarity
└── benchmark/
    ├── compare.ts         Cell-level scoring
    ├── runner.ts          Case and suite execution
    └── types.ts

fixtures/benchmark/        Synthetic cases — see that directory's README
scripts/run-benchmark.ts   CLI
```

## Tests

80 tests, no network and no API key. The pipeline is deterministic given a
response body, so a stub client exercises every branch including all three error
paths.

The suite also validates the fixtures themselves — that every case's document
exists, that its ground truth satisfies the schema, that it has at least one
scoreable cell, and that no ground-truth tier failed to normalize. A drifted
fixture fails in `npm test` rather than partway through a paid benchmark run.

Writing these tests found three real defects in the code they cover: a tier
alias table that missed separator-free labels like `emp_children`, an `HSA`
plan type that folded to `HDHP` only when it appeared inside a longer name, and
a plan-name match threshold with a much thinner margin than it looked like. All
three are fixed; the last is now documented in a test that fails if the margin
moves.

## About the fixtures

Every fixture is synthetic. Carrier names, group names, and rates are invented.
No real renewal letter or client data appears here and none should ever be
committed — that material is confidential, and a public repo is the wrong place
for it.

## License

All rights reserved. Published for portfolio review; see [LICENSE](LICENSE).

---

Christopher Goodbaudy — [chrisg@thoughtsparkai.com](mailto:chrisg@thoughtsparkai.com)
