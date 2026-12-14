# Pakistan HEC Policy Assistant

Find the relevant page in Pakistan's Undergraduate Education Policy v1.1 or Graduate Education Policy 2023. The browser interface and CLI both return cited passages with direct links to the physical PDF page.

![Search interface](preview.png)

## Run it

Requires Node.js 22.13 or newer.

```sh
npm ci
npm run index
npm start
```

Open [http://127.0.0.1:4177](http://127.0.0.1:4177). The first index build downloads and verifies two PDFs from HEC. The application then searches a local index. There are no accounts or keys to configure.

```sh
npm run ask -- "What are the coursework options for an MS degree?" --scope gep
npm run ask -- "What credit hours does the bachelor capstone carry?" --scope ugep --json
```

The index and downloaded PDFs are stored in `.hec-cache/` and excluded from version control. Use `--cache DIR` to choose another location. If you already downloaded the documents, save them as `ugep.pdf` and `gep.pdf` in one directory, then run `npm run index -- --pdf-dir DIR`. Those files must match the pinned revisions.

## Check your local files offline

After indexing, run `npm run doctor` to check both PDF hashes and compare every indexed passage against a fresh extraction. This reads local files only. It leaves your cache unchanged and exits with code 1 if verification fails.

If you indexed from a separate PDF directory, supply it again. For a machine-readable report, run

```sh
npm run --silent doctor -- --cache .hec-cache --pdf-dir DIR --json
```

Replace `DIR` with the folder holding both PDFs. An index can still answer queries when the PDFs are absent, but the check needs both originals. If only the index is damaged, rebuild with `npm run index` using the same paths. For a hash mismatch, keep the suspect files for comparison and build a separate cache with `npm run index -- --cache .hec-cache-new`. A changed HEC edition requires review before the pins can be updated.

## Scope and evidence

| Source | PDF pages indexed |
| --- | --- |
| [Undergraduate Education Policy v1.1](https://www.hec.gov.pk/english/policies/Pages/UGEP.aspx) | 5–16 of 18 |
| [Graduate Education Policy 2023](https://www.hec.gov.pk/english/policies/Pages/GEP.aspx) | 5–34 of 34 |

Page links use the PDF viewer's physical page count. A printed page label can differ. The SHA-256 pins are in [the source manifest](src/sources.mjs). If a download changes, indexing stops so the new edition and page labels can be reviewed. Keep your verified PDF for comparison if an official URL later serves another revision.

This is an independent tool for the two indexed editions. Use HEC and your institution for later circulars, current requirements and individual decisions. Search currently accepts English queries. Site-specific admissions, fees, scholarship deadlines, attestation status and similar questions are outside the index. An abstention means no strong match was found. An excerpt is evidence to consult alongside the complete source page, especially around exceptions and tables.

## Retrieval and optional model

1. **Build.** Download or read the pinned PDFs, validate their hashes, and use PDF.js to extract page text. Layout spacing and list markers split passages within each page.
2. **Search.** BM25 ranks passages. The default also normalizes common terms and acronyms, recognizes an indicated degree level, boosts matching headings, and returns at most one passage per physical page.
3. **Ground.** The interface shows source extracts and official PDF links. Low-evidence and clearly out-of-scope queries abstain.

For an optional local model picker, run Ollama on its default loopback port and use a locally installed model:

```sh
npm start -- --model YOUR_LOCAL_MODEL
npm run ask -- "How long can a PhD take?" --model YOUR_LOCAL_MODEL
```

The picker receives only the supplied question and retrieved excerpts. The program checks each returned quote against the named excerpt and falls back to ranked evidence if the model is unavailable or fails validation. These checks verify quote provenance. Assessing whether a quote fully answers a question still requires reading its context. [Ollama structured outputs](https://docs.ollama.com/capabilities/structured-outputs)

## Reproduce the evaluation

```sh
npm test
npm run eval
npm run eval -- --dataset evaluation/holdout.json
npm run eval -- --save evaluation/local-results.json
```

The index contains **424 passages**. The original [development cases](evaluation/questions.json) contain 43 page-labeled answerable questions and 10 out-of-scope questions. This set informed retrieval development.

| Mode | Page hit@1 | Page hit@3 | Page hit@5 | Out-of-scope abstentions |
| --- | ---: | ---: | ---: | ---: |
| Lexical baseline | 26/43 | 38/43 | 39/43 | 10/10 |
| Normalization, heading boost and degree scope | 30/43 | 41/43 | 43/43 | 10/10 |

A small independent [holdout smoke set](evaluation/holdout.json) added after retrieval was frozen has 12 page-labeled answerable questions and four out-of-scope questions. Both modes ranked a labeled page first for all 12 and abstained on all four. A hit means a labeled PDF page appeared in the first *k* results. The evaluation measures retrieval and abstention on these questions. Advice accuracy, answer completeness and model behavior on broader or live data would need separate evaluation.

GitHub Actions runs the deterministic tests on Node.js 22 and 24. A separate manual workflow downloads the external PDFs and reruns both evaluation sets.
