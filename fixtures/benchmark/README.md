# Benchmark fixtures

Every fixture in this directory is **synthetic**. Carrier names, group names,
group IDs, and rates are invented. No real renewal letter, employer, or census
data appears here, and none should ever be committed — these documents are the
kind of material that carries client-confidential information, and a public
repository is the wrong place for it.

## Layout

```
fixtures/benchmark/
├── cases.json                 # the suite: one entry per case
└── <case-name>/
    ├── document.txt           # the source document (.txt or .pdf)
    └── ground-truth.json      # hand-verified expected extraction
```

`cases.json` entries are `{ label, carrier, documentPath, groundTruthPath }`,
with paths relative to this directory.

## Adding a case

1. Create `fixtures/benchmark/<case-name>/`.
2. Add the source document as `document.txt` (or `document.pdf` — the runner
   base64-encodes PDFs and sends them to Claude's native PDF reader).
3. Write `ground-truth.json` **by hand**, reading the document yourself.
4. Add an entry to `cases.json`.
5. Run `npm run benchmark` and confirm the case appears.

## The one rule about ground truth

**Never generate ground truth by running the extractor and correcting its
output.** The benchmark then measures how well the model reproduces its own
mistakes, and every systematic error it makes gets ratified as correct. Read the
document, transcribe the numbers, and let the run disagree with you.

Ground truth is parsed through the same Zod schema as model output, so a fixture
that drifts out of shape fails loudly at load time rather than quietly scoring
against something nothing can match.

## What a good suite covers

The two synthetic cases here are illustrative, not exhaustive. A suite intended
to support an accuracy claim should span the formats that actually break
extraction:

- a clean single-plan rate table (the easy baseline)
- current-vs-renewal columns in one table (tests `offer_role` assignment)
- composite tiers (`EE+1`, `EE+2+`) alongside spelled-out ones
- multiple lines of coverage (medical + dental) in a single letter
- a non-renewal notice with no rate table
- a low-quality scan, if the production input includes them
