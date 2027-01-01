# UNHRDB — UN Human Rights Database

[![DOI](https://zenodo.org/badge/DOI/10.5281/zenodo.10495719.svg)](https://doi.org/10.5281/zenodo.10495719)
[![License: PolyForm Noncommercial](https://img.shields.io/badge/code-PolyForm%20Noncommercial-blue.svg)](LICENSE)
[![Dataset: CC BY-NC-SA 4.0](https://img.shields.io/badge/data-CC%20BY--NC--SA%204.0-green.svg)](LICENSE-DATA)
[![Hugging Face](https://img.shields.io/badge/dataset-Hugging%20Face-yellow.svg)](https://huggingface.co/datasets/lszoszk/treaty-bodies-general-comments)

UNHRDB is a research environment for finding and citing what UN
human rights mechanisms actually wrote. It treats UN documents as structured,
paragraph-level research material while keeping every result connected to its
original document symbol and context.

- **Live application:** https://lszoszk.github.io/generalcomments/
- **Search with other human rights systems:** https://lszoszk.github.io/humanrights/
- **General Comments by committee:** https://lszoszk.github.io/generalcomments/committee/
- **Special Procedures reports by mandate:** https://lszoszk.github.io/generalcomments/mandate/
- **Decisions by State:** https://lszoszk.github.io/generalcomments/country/
- **General Comments dataset:** https://huggingface.co/datasets/lszoszk/treaty-bodies-general-comments
- **MCP integration:** https://github.com/lszoszk/mcp-unhrdb
- **Claude skills:** a plugin with the connector and three research skills —
  [install](https://github.com/lszoszk/mcp-unhrdb#skills-for-claude); skills for
  the recommendations to States come with [UHRI+](https://lszoszk.github.io/UnitedNations_recommendations/skills/README.md)
- **Methodology:** [METHODOLOGY.md](METHODOLOGY.md)
- **Document status audit:** [STATUS_AUDIT.md](STATUS_AUDIT.md)

## Coverage

The December 2026 public build contains 335,807 searchable paragraphs across 6,294
documents:

| Collection | Coverage |
|---|---:|
| Treaty Body General Comments and Recommendations | 195 documents |
| Individual-communication jurisprudence | 4,468 cases from 8 mechanisms |
| Thematic Special Procedures reports | 1,631 reports from 46 mandates |
| Recommendations to States (UHRI, live) | 267,942 records from 70 mechanisms to 199 States, 2006–2026 |

The Recommendations scope is not part of the static corpus: concluding
observations, Universal Periodic Review and country-visit recommendations are
queried live from the UHRI dataset service this project runs on its server (a
mirror of the OHCHR Universal Human Rights Index export); only the filter
vocabularies ship with the site (`docs/rec/vocab.json`).

Coverage changes as the source collections are synchronised. The application
publishes build dates, collection-level provenance, and known gaps alongside
the data.

## What it does

- Searches legal text at paragraph level with exact word forms and phrases,
  implicit/explicit `AND`, `OR`, grouped exclusions (`A NOT B` or `A -B`),
  explicit prefix wildcards, and
  filters. A positive term is required for exclusions so every query stays on
  the indexed path; negative-only searches are rejected with an explanation.
- Keeps General Comments, jurisprudence, and Special Procedures as distinct
  source collections rather than blending their authority or provenance.
- Checks the UN citations in a pasted text (`#check`): symbols, "General
  Comment No. N", "Communication No. N/YYYY" and case names are resolved
  against the catalogue, superseded texts and invented ones are flagged,
  pinpointed paragraphs are verified and quotations compared word by word
  with the source, all in the browser.
- Opens results in a source-first document reader with paragraph identifiers,
  context, bookmarks, notes, and citation export.
- Reconstructs and audits document structure, OCR provenance, footnotes, and
  links to authoritative UN records.
- Provides an experimental extractive Ask workflow that returns verbatim
  Committee passages rather than generated legal answers.
- Exposes General Comments and UHRI recommendations to MCP-capable clients via
  the companion `mcp-unhrdb` server.
- Ships [Claude skills](https://github.com/lszoszk/mcp-unhrdb#skills-for-claude)
  for researching UN human rights law with verbatim, paragraph-cited sources,
  checking UN citations in a text and analysing treaty-body case law (skills for
  recommendations to States are published with [UHRI+](https://lszoszk.github.io/UnitedNations_recommendations/skills/README.md)). Install in Claude Code with
  `/plugin marketplace add lszoszk/mcp-unhrdb` and
  `/plugin install unhrdb@mcp-unhrdb`.

## Run locally

The published application is static and can be served directly from `docs/`:

```bash
git clone https://github.com/lszoszk/generalcomments.git
cd generalcomments
python3 -m http.server 8000 --directory docs
```

Then open http://127.0.0.1:8000.

## Data and reproducibility

The General Comments and Recommendations corpus is distributed as Parquet on
[Hugging Face](https://huggingface.co/datasets/lszoszk/treaty-bodies-general-comments).
This repository holds the published site. The preparation, ingestion,
validation, and audit code that produces the build is kept in a separate,
private repository; researchers who need it can contact the authors.
[`PUBLIC_FILES`](PUBLIC_FILES) lists what this repository may contain, and a
check on every push enforces it. See
[METHODOLOGY.md](METHODOLOGY.md) and the public coverage information in the
application for limitations and provenance.

The Hugging Face package covers General Comments and Recommendations. The
jurisprudence and Special Procedures collections are not currently distributed
as part of that dataset package.

## Citation

For the evolving software, use the concept DOI:

> Szoszkiewicz, Ł., & Kowalska, Z. (2026). *UNHRDB — UN Human Rights
> Database* (Version 2.2.0) [Computer software]. Zenodo.
> https://doi.org/10.5281/zenodo.10495719

GitHub also exposes machine-readable citation metadata from
[`CITATION.cff`](CITATION.cff). Cite a fixed Zenodo version when an exact
software snapshot is required for reproducibility.

When relying on a legal proposition or quoting a paragraph, cite the original
UN document symbol and printed paragraph number, for example `CRC/C/GC/25 ¶12`.
The database citation supplements rather than replaces the primary legal
source.

## Citation graph

`docs/citations/graph.json` lists every reference one document makes to
another (UN symbols, "general comment No. N", "communication No. N/YYYY",
in bodies and footnotes), with the citing paragraph ids; `graph.csv` holds the
same edges as CSV, and `index.json` the per-document adjacency the reader uses
for "Cited by" / "Cites". The files are rebuilt with every corpus change and
registered in `docs/manifest.json`.

## Licensing

This repository contains distinct works under distinct terms:

- **Software:** PolyForm Noncommercial License 1.0.0; research, education,
  non-profit, and personal use are permitted, while commercial use requires a
  separate licence. See [LICENSE](LICENSE).
- **Curated dataset and annotations:** Creative Commons
  Attribution-NonCommercial-ShareAlike 4.0 International, see
  [LICENSE-DATA](LICENSE-DATA).
- **Underlying UN documents:** remain subject to United Nations content terms
  and are not re-licensed by this project.

See [NOTICE](NOTICE) for the detailed boundary between software, curation, and
source documents.

## Authors and contact

- Łukasz Szoszkiewicz, Adam Mickiewicz University,
  [ORCID 0000-0001-6671-2893](https://orcid.org/0000-0001-6671-2893)
- Zuzanna Kowalska, Adam Mickiewicz University

Issues, missing documents, and corrections can be reported through the GitHub
issue tracker. General contact: l.szoszkiewicz@amu.edu.pl.
