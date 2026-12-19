# KG-RAG: Domain-Agnostic Knowledge Graph RAG

> Turn raw text into a **schema-validated knowledge graph** with a small team of LLM agents, then answer natural-language questions over it with **hybrid graph + semantic retrieval**. Switching domains means writing a JSON schema, not new code.

![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178c6) ![Node](https://img.shields.io/badge/Node.js-20%2B-339933) ![LLM](https://img.shields.io/badge/LLM-Groq-f55036) ![License](https://img.shields.io/badge/license-MIT-green)

This repository is the reference implementation of the paper **"Domain-Agnostic KG-RAG: A Lightweight Framework with LLM-Driven Ingestion and Temporal-Semantic Capabilities"** (Shivam Kumar, Dinesh Kumar Saini, Manipal University Jaipur). The LaTeX source is in [`docs/kg_rag_paper.tex`](docs/kg_rag_paper.tex).

---

## Table of Contents

- [Why this project](#why-this-project)
- [Key features](#key-features)
- [Results at a glance](#results-at-a-glance)
- [How it works](#how-it-works)
- [Project structure](#project-structure)
- [Getting started](#getting-started)
- [Using the CLI](#using-the-cli)
- [Schemas: defining a domain](#schemas-defining-a-domain)
- [Programmatic usage](#programmatic-usage)
- [Reproducing the experiments](#reproducing-the-experiments)
- [npm scripts reference](#npm-scripts-reference)
- [Models, caching and rate limits](#models-caching-and-rate-limits)
- [Performance](#performance)
- [Limitations and roadmap](#limitations-and-roadmap)
- [Documentation and citation](#documentation-and-citation)
- [License and author](#license-and-author)

---

## Why this project

Most knowledge-graph RAG stacks are either tied to a single domain (medical, legal, …) or need a heavy setup: LangChain, a Neo4j server, paid embedding APIs. This project takes the opposite approach:

| | Typical LangChain + Neo4j stack | KG-RAG (this repo) |
|---|---|---|
| Setup | Docker, graph DB server, several SDKs | `npm install` and one API key |
| New domain | New code / new wrapper classes | New JSON schema file |
| Quality control | Type constraints only | 3 validation layers (structure → rules → LLM semantics) |
| Retrieval | Vector search *or* graph query | Graph traversal **and** embeddings, fused |
| Storage | Vendor DB | In-memory [Graphology](https://graphology.github.io/) graph, JSON snapshots |
| Cost | Hosted DB + paid LLM | Runs on Groq's free tier; embeddings run locally |

Example of what it does:

```text
Input text : "BRCA1 gene mutations increase breast cancer risk.
              Olaparib treats BRCA-mutated breast cancer."

Entities   : BRCA1 (Gene) · breast cancer (Disease) · Olaparib (Drug)
Relations  : BRCA1 ──causes──▶ breast cancer
             Olaparib ──treats──▶ breast cancer

Question   : "What treats breast cancer?"
Answer     : "Olaparib treats breast cancer, particularly BRCA-mutated cases."
```

---

## Key features

- **Agentic ingestion pipeline.** Separate, independently testable agents for entity extraction, relationship extraction, graph population, validation, retrieval and question answering.
- **Schema-driven and domain-agnostic.** Entity types, relation types (with allowed source → target types), required properties, validation rules and few-shot examples all live in a JSON schema. The same code ran on biomedical abstracts, 15+ DBpedia domains, Wikipedia multi-hop QA and fiction.
- **Three-layer validation.** L1 structural checks, L2 schema and domain rules, L3 LLM semantic consistency. In the paper this took BC5CDR precision from 72% (raw LLM) to 100%.
- **Hybrid retrieval.** BFS graph expansion from seed entities is fused with cosine similarity over local `all-MiniLM-L6-v2` embeddings. Weights are configurable (default 0.6 graph / 0.4 vector).
- **Multi-hop question answering.** The `QueryAgent` checks whether the retrieved context is enough to answer. If it isn't, it runs a second hop, falling back to vector search to bridge entities that aren't directly linked.
- **Temporal reasoning.** Schemas can enable timestamps on entities and relations, and the graph supports `getEntitiesAtTime`, `getEventsBefore` and `getEventsAfter`.
- **Flexible schema modes.** `manual` mode strictly enforces the schema; `dynamic`/`hybrid` modes accept and register relation types and properties the LLM discovers.
- **Built for free-tier LLMs.** Comma-separated API keys are rotated round-robin, retries are automatic, and every LLM response is cached on disk so re-runs cost nothing.
- **Benchmarks included.** Loaders, evaluators and scripts for BC5CDR, WebNLG and HotpotQA, plus raw-LLM baselines.

---

## Results at a glance

All numbers come from the paper (zero-shot, no fine-tuning; extraction with `llama-3.1-8b-instant` on Groq, embeddings with `all-MiniLM-L6-v2`). The raw outputs are in [`data/results/`](data/results).

**Entity extraction across domains (only the schema changed between runs)**

| Dataset | Domain | Sample | Precision | Recall | F1 |
|---|---|---|---|---|---|
| BC5CDR | Biomedical (Chemical, Disease) | 100 docs / 787 gold entities | **1.000** | 0.783 | **0.879** |
| WebNLG 2020 | 15+ DBpedia domains | 100 records (seed 42) | 0.959 | 0.772 | 0.856 |

**Compared with fine-tuned biomedical NER (BC5CDR, entity F1)**

| System | Precision | Recall | F1 | Training |
|---|---|---|---|---|
| BioBERT | 0.89 | 0.91 | 0.90 | Fine-tuned |
| PubMedBERT | 0.90 | 0.92 | 0.91 | Domain pre-trained |
| **KG-RAG (ours)** | **1.00** | 0.78 | 0.88 | **Zero-shot** |

**Validation-layer ablation (BC5CDR)**

| Configuration | Precision | Recall | F1 |
|---|---|---|---|
| No validation (raw LLM) | 0.72 | 0.94 | 0.82 |
| L1 only (schema) | 0.88 | 0.86 | 0.87 |
| L1 + L2 (+ domain rules) | 0.94 | 0.84 | 0.89 |
| Full system (L1–L3) | **1.00** | 0.78 | 0.88 |

**Other findings**

- **WebNLG, schema vs. no schema:** the same Llama-3.1-8B model *without* schema guidance produced 0 parseable triples out of 100 records, against 0.86 entity F1 *with* the schema. Triple-level F1 is low (0.12) because the predicate names the LLM picks rarely match the gold vocabulary.
- **HotpotQA multi-hop QA (50 questions, two-hop hybrid retrieval, Llama-3.3-70B):** 58.0% overall, 71.4% on comparison questions and 52.8% on bridge questions.
- **Precision first:** the pipeline is deliberately conservative. Of the missed entities, 28% were abbreviations, 45% boundary ambiguity and 27% nested noun phrases. All three are fixable in the schema, not the architecture.

---

## How it works

### Architecture

```mermaid
flowchart LR
    subgraph Ingestion
        T[Raw text] --> EE[EntityExtractor]
        T --> RE[RelationshipExtractor]
        EE --> KP[KGPopulator<br/>entity resolution + dedup]
        RE --> KP
    end
    S[(JSON schema)] -.guides.-> EE
    S -.guides.-> RE
    S -.constrains.-> KG
    KP -->|schema-checked insert| KG[(GenericKG<br/>Graphology graph)]
    KG <-->|validateGraph| SV{SemanticValidator<br/>L1 → L2 → L3}
    subgraph Question answering
        Q[Question] --> QA[QueryAgent]
        QA --> HR[HybridRetriever<br/>graph BFS + embeddings]
        HR <--> KG
        HR --> QA
        QA --> A[Answer + confidence]
    end
```

### 1. Ingestion

| Step | Component | What it does |
|---|---|---|
| Entity extraction | `agents/EntityExtractor.ts` | Prompts the LLM with the schema's entity types, required properties and few-shot examples. Returns typed entities with properties, then filters stopwords and junk spans. |
| | `agents/RegexEntityExtractor.ts` | Alternative extractor: regex proper-noun candidates refined by the LLM. Used for open-domain HotpotQA. |
| Relationship extraction | `agents/RelationshipExtractor.ts` | Extracts `(source, relation, target)` triples restricted to the schema's relation types, and recovers JSON from noisy or reasoning-model output. |
| Population | `agents/KGPopulator.ts` | Resolves entities (case and fuzzy name matching, e.g. "Shivam" ≈ "Shivam Kumar"), deduplicates them, maps triples onto node IDs and inserts only what the schema allows. `populateFromTextEnhanced()` adds chunking (2,000 chars, 200 overlap), context enrichment between chunks and relationship-strength scoring. |
| Link prediction | `agents/EdgePredictor.ts` | Optional two-stage LLM pass that proposes missing edges between existing nodes above a confidence threshold. |

### 2. Validation

Validation happens in two places. As each item is inserted, `GenericKG` checks it against the schema: unknown entity types are rejected, and in `manual` mode so are relations with the wrong source or target types. Afterwards, `agents/SemanticValidator.ts` runs a full three-layer pass over the finished graph. The cheap checks run first, so the LLM only sees graphs that are already structurally sound.

| Layer | Checks | Example rejection |
|---|---|---|
| **L1: structural** | Every node has an id, label and properties; edges have a label and point at nodes that exist | An edge whose target node was never created |
| **L2: schema / domain rules** | Node and relation types exist in the schema; relation source and target types match `fromTypes` / `toTypes`; domain validators (`wrappers/medical`, `story`, `dag`) | A `Symptom` node the schema doesn't define · `Gene ──treats──▶ Disease` (only a `Drug` may *treat*) |
| **L3: semantic (LLM)** | Contradictions and implausible facts across the graph | A drug that both *treats* and *causes* the same disease |

Call it with `populator.validateGraph()` or `new SemanticValidator(key).validateAll(snapshot, schema, { skipLLM })`.

### 3. Storage

- **`GraphEngine.ts`**: a thin, typed layer over a Graphology `MultiDirectedGraph`. Handles node and edge CRUD, filtered neighbor lookup, BFS `subgraph()` extraction, and `toJSON()` / `fromJSON()` snapshots.
- **`wrappers/GenericKG.ts`**: the domain-agnostic KG. It extends `GraphEngine` with schema enforcement, lookups by type and name, stats, temporal queries and schema modes. `loadSchema(name)` reads `src/schemas/<name>-schema.json`; `createKG(name, mode)` builds a graph for that schema.
- **`wrappers/{medical,story,dag}`**: the original hand-written domain wrappers. They are kept for their L2 domain validators and the demos. New domains should use `GenericKG` and a schema instead.

### 4. Retrieval and answering

- **`kg-rag/RealVectorStore.ts`**: an in-process embedding index using `Xenova/all-MiniLM-L6-v2` (384-dim, run locally via `@xenova/transformers`, no API calls).
- **`agents/HybridRetriever.ts`**: expands a subgraph from seed nodes (default depth 2, at most 50 nodes, and it won't expand through "super nodes"), runs a vector search (top-k 20), and fuses the two scores: `score = 0.6 · graph + 0.4 · vector`. With no seeds it falls back to vector-only retrieval.
- **`agents/QueryAgent.ts`**: answers a question in five steps.
  1. Extract search terms from the question.
  2. Run a hybrid retrieval.
  3. Ask the LLM whether the retrieved context can answer the question.
  4. If not, run a **second hop**: look up the missing entity (fuzzy match first, then vector search as a semantic bridge), retrieve its neighborhood and merge the two subgraphs.
  5. Generate the final answer.

  It returns `{ answer, confidence, entities, subGraph, retrievalMethod, processingTime }`.
- **`kg-rag/KGRAGEngine.ts`, `QueryParser.ts`, `MockVectorStore.ts`**: the earlier, LLM-free RAG engine (keyword vector store). Kept for `kg-rag-demo` and offline tests.

---

## Project structure

```text
KG_RAG/
├── src/
│   ├── GraphEngine.ts          # Core typed graph engine (Graphology)
│   ├── Schema.ts               # Schema types + SchemaValidator
│   ├── types.ts                # Node / Edge / Snapshot types
│   ├── agents/                 # LLM-powered pipeline components
│   │   ├── EntityExtractor.ts        # schema-guided entity extraction
│   │   ├── RegexEntityExtractor.ts   # regex candidates + LLM (open domain)
│   │   ├── SimpleEntityExtractor.ts  # pure-regex proper-noun extractor
│   │   ├── RelationshipExtractor.ts  # schema-guided triple extraction
│   │   ├── KGPopulator.ts            # orchestrates ingestion into the KG
│   │   ├── SemanticValidator.ts      # L1 / L2 / L3 validation
│   │   ├── EdgePredictor.ts          # LLM link prediction
│   │   ├── HybridRetriever.ts        # graph + vector retrieval
│   │   └── QueryAgent.ts             # multi-hop natural-language QA
│   ├── wrappers/
│   │   ├── GenericKG.ts        # domain-agnostic KG + loadSchema/createKG
│   │   ├── medical/ story/ dag/      # legacy wrappers + domain rule validators
│   │   └── index.ts
│   ├── kg-rag/                 # vector stores and the earlier KG-RAG engine
│   ├── llm/                    # LLM interface + Groq client (rotation, retries, cache)
│   ├── utils/                  # LLMCache (disk cache), id generation
│   ├── schemas/                # domain definitions (*.json), see "Schemas"
│   ├── datasets/               # parsers + evaluators: BC5CDR, HotpotQA, WebNLG
│   ├── cli/                    # `npm run ingest` / `npm run query`
│   ├── examples/               # small demos, mostly offline
│   ├── experiments/            # scripts that reproduce the paper's results
│   ├── tests/                  # smoke / integration tests per component
│   └── debug/                  # one-off diagnostics used during HotpotQA tuning
├── data/
│   ├── bc5cdr/                 # BioCreative V CDR corpus (PubTator format)
│   ├── hotpotqa/               # HotpotQA dev set (distractor setting)
│   ├── WebNLG/                 # WebNLG 2020 training split (CSV)
│   ├── graphs/                 # knowledge graphs built by the experiments (JSON snapshots)
│   ├── results/                # metrics produced by the experiments
│   └── sample/                 # short texts for trying the CLI
├── docs/
│   ├── kg_rag_paper.tex                    # paper (LaTeX source)
│   └── TIBS2026_KG_RAG_Presentation.pptx   # conference talk slides
├── package.json
├── tsconfig.json
└── LICENSE
```

---

## Getting started

### Prerequisites

- **Node.js 20+** and npm
- A free **Groq API key** from <https://console.groq.com> (no credit card needed)
- About 400 MB of disk for `node_modules` (mostly the local embedding stack: ONNX runtime + Transformers.js). The embedding model (~25 MB) downloads from Hugging Face the first time a retriever is used, then stays cached.

### 1. Install

```bash
git clone https://github.com/Ashborne-lab/KG_RAG.git
cd KG_RAG
npm install
```

### 2. Configure

Create a `.env` file in the project root (it is git-ignored):

```dotenv
# One key, or several separated by commas. Several keys are rotated round-robin,
# which spreads the load across free-tier rate limits.
GROQ_API_KEY=gsk_key_one,gsk_key_two

# Optional: default schema for the CLI (medical if unset)
SCHEMA=medical
```

### 3. Check the install (no API key needed)

```bash
npm test               # offline: GenericKG on medical/story schemas, schema validation, WebNLG helpers
npm run demo           # story-graph demo
npm run demo:temporal  # temporal queries on a medical timeline
npm run typecheck      # tsc --noEmit
```

---

## Using the CLI

### Ingest documents

```bash
npm run ingest text "BRCA1 gene mutations cause breast cancer. Olaparib treats BRCA1-mutated cancers."
npm run ingest file data/sample/demo-medical.txt
npm run ingest dir path/to/docs            # every .txt in a folder
npm run ingest dir path/to/docs -- -r      # recursive
npm run ingest stats                       # node/edge counts by type
```

Each ingest run extracts, validates and builds a **new** graph, then saves it to `data/kg-state.json`, overwriting the previous one. To build one graph from many files, put them in a folder and use `ingest dir`.

### Ask questions

```bash
npm run query                                         # interactive REPL (Ctrl+C to exit)
npm run query -- -q "What treats breast cancer?"      # single question
npm run query -- --load data/graphs/bc5cdr-kg.json    # query a different saved graph
```

```text
> What treats breast cancer?
> What causes ovarian cancer?
> Tell me about BRCA1
```

### Choosing a schema

The CLI reads the schema from the `SCHEMA` environment variable. It defaults to `medical`, and you can also set it in `.env`:

```bash
# bash / zsh
SCHEMA=story npm run ingest file data/sample/demo-story.txt
SCHEMA=story npm run query
```

```powershell
# Windows PowerShell
$env:SCHEMA = "general"; npm run ingest file data/sample/test-general.txt
```

The prebuilt benchmark graphs need their matching schema, e.g. `SCHEMA=hotpotqa npm run query -- --load data/graphs/hotpotqa-kg.json`.

---

## Schemas: defining a domain

A schema is a JSON file in `src/schemas/` named `<domain>-schema.json`. These ship with the repo:

| Schema | Entity types | Relation types | Temporal | Used for |
|---|---|---|---|---|
| `medical` | 9 (Gene, Protein, Disease, Drug, Chemical, Pathway, Patient, Treatment, …) | 9 (encodes, treats, causes, interacts_with, …) | ✓ | CLI default, demos |
| `bc5cdr` | 2 (Chemical, Disease) | 4 (induces, treats, associated_with, CID) | | BC5CDR benchmark |
| `webnlg` | 7 (Person, Place, Organization, Event, Creative_Work, …) | 37 DBpedia-style predicates | | WebNLG benchmark |
| `hotpotqa` | 3 (Entity, Fact, Concept) | 25 open-domain relations | | HotpotQA benchmark |
| `general` | 11 (Person, Organization, Place, Event, Product, Technology, …) | 16 | ✓ | General-purpose text |
| `generic` | 6 (Document, Person, Organization, Place, Event, Concept) | 4 | ✓ | Minimal starting point |
| `story` | 4 (Character, Event, Location, Arc) | 6 (loves, hates, causes, occursAt, …) | | Narrative demo |

### Schema format

```jsonc
{
  "domain": "legal",
  "version": "1.0",
  "description": "Contracts, parties and obligations",
  "entityTypes": [
    { "name": "Party",    "requiredProps": ["name"], "optionalProps": ["jurisdiction"] },
    { "name": "Contract", "requiredProps": ["name"], "supportsTemporal": true },
    { "name": "Clause",   "requiredProps": ["name"] }
  ],
  "relationTypes": [
    { "name": "signed",   "fromTypes": ["Party"],    "toTypes": ["Contract"], "supportsTemporal": true },
    { "name": "contains", "fromTypes": ["Contract"], "toTypes": ["Clause"] }
  ],
  "validationRules": "A Clause belongs to exactly one Contract.",     // optional, fed to L3
  "extractionExamples": [                                            // optional few-shot examples
    { "text": "Acme Corp signed the NDA on 2024-01-05.", "output": [ /* … */ ] }
  ],
  "temporalConfig": { "enabled": true, "timeFormat": "date" }        // optional
}
```

Save it as `src/schemas/legal-schema.json` and the whole pipeline (CLI, agents, validator) picks it up:

```bash
SCHEMA=legal npm run ingest file contracts.txt
```

### Schema modes

`createKG(name, mode)` controls how strictly the graph follows the schema:

| Mode | Behaviour |
|---|---|
| `manual` (default) | Strict. Entities and relations outside the schema are rejected. Use it for high-precision domains. |
| `dynamic` / `hybrid` | The schema is a starting point. New relation types and properties found by the LLM are registered and logged as warnings instead of rejected. Use it for exploratory or open-domain text. |

---

## Programmatic usage

The snippets assume a file inside `src/` (e.g. `src/examples/my-script.ts`, run with `npx tsx src/examples/my-script.ts`).

### Build a graph and ask questions

```typescript
import 'dotenv/config';
import { createKG, loadSchema } from '../wrappers/GenericKG.js';
import { KGPopulator } from '../agents/KGPopulator.js';
import { QueryAgent } from '../agents/QueryAgent.js';

const apiKey = process.env.GROQ_API_KEY!;     // may contain several comma-separated keys
const schema = loadSchema('medical');
const kg = createKG('medical');               // manual (strict) mode

const populator = new KGPopulator(apiKey, kg, schema);
const stats = await populator.populateFromText(
  'BRCA1 mutations increase breast cancer risk. Olaparib treats BRCA-mutated breast cancer.'
);
console.log(`+${stats.addedEntities} entities, +${stats.addedRelationships} relations`, stats.byType);

const agent = new QueryAgent(apiKey, kg, schema);
const result = await agent.query('What treats breast cancer?');
console.log(result.answer, result.confidence, result.retrievalMethod);
```

### Validate

```typescript
const report = await populator.validateGraph();          // L1 → L2 → L3
// cheaper, no LLM call: await populator.validateGraph(true)
console.log(report.valid, report.breakdown.structural, report.breakdown.domainRules, report.breakdown.semanticLLM);
```

### Long documents

```typescript
await populator.populateFromTextEnhanced(longText, {
  chunkSize: 2000, chunkOverlap: 200, minRelationshipStrength: 0.6,
});
```

### Temporal queries

```typescript
const cutoff = Date.parse('2024-03-01');
kg.getEventsBefore(cutoff, 'Event');   // events before a time, optionally by type
kg.getEventsAfter(cutoff);
kg.getEntitiesAtTime(cutoff);          // entities valid at that instant
```

### Save and load

```typescript
import { writeFileSync, readFileSync } from 'fs';
writeFileSync('my-graph.json', JSON.stringify(kg.toJSON()));
const kg2 = createKG('medical');
kg2.fromJSON(JSON.parse(readFileSync('my-graph.json', 'utf-8')));
```

---

## Reproducing the experiments

### Datasets (included in `data/`)

| Dataset | Path | Contents | Source |
|---|---|---|---|
| BC5CDR | `data/bc5cdr/CDR_{Training,Development,Test}Set.PubTator.txt` | PubMed abstracts with Chemical/Disease mentions and CID relations | [BioCreative V CDR](https://biocreative.bioinformatics.udel.edu/tasks/biocreative-v/track-3-cdr/) |
| HotpotQA | `data/hotpotqa/hotpot_dev_distractor_v1.json` | Multi-hop Wikipedia QA, distractor setting (dev) | [hotpotqa.github.io](https://hotpotqa.github.io/) |
| WebNLG 2020 | `data/WebNLG/webNLG2020_train.csv` | DBpedia triples paired with text, 15+ categories | [WebNLG challenge](https://gitlab.com/shimorina/webnlg-dataset) |

The datasets are redistributed here only so the results can be reproduced. Their original licences apply.

### Commands

Every experiment needs `GROQ_API_KEY` and must be run from the repository root.

| Benchmark | Command | Output |
|---|---|---|
| **BC5CDR** entity/relation extraction | `npm run exp:bc5cdr` | `data/results/bc5cdr-results.json`, `data/graphs/bc5cdr-kg.json` |
| BC5CDR raw-LLM baseline | `npm run exp:bc5cdr:baseline` | `data/results/baseline-bc5cdr-results.json` |
| **WebNLG** cross-domain extraction | `npm run exp:webnlg` | `data/results/webnlg-results.json`, `data/graphs/webnlg-kg-sample.json` |
| WebNLG raw-LLM baseline | `npm run exp:webnlg:baseline` | `data/results/baseline-webnlg-results.json` |
| WebNLG strict vs. semantic predicate matching | `npx tsx src/experiments/webnlg-semantic-eval.ts` | `data/results/webnlg-semantic-results.json` |
| **HotpotQA**, step 1: build the KG from 50 questions | `npm run exp:hotpotqa:build` | `data/graphs/hotpotqa-kg.json` |
| HotpotQA, step 2: answer + LLM-judged accuracy | `npm run exp:hotpotqa:eval` | console report (bridge / comparison / overall) |
| HotpotQA LLM-only sanity baseline (5 questions, raw paragraphs, no KG) | `npm run exp:hotpotqa:baseline` | console report |
| Parameter sensitivity (θ, λ) | `npx tsx src/experiments/parameter-sensitivity.ts` | `data/results/parameter-sensitivity.{csv,json}` |
| Token efficiency | `npx tsx src/experiments/token-efficiency.ts` | `data/results/token-efficiency.json` |
| Embedding benchmark | `npx tsx src/experiments/benchmark-embeddings.ts` | console report |

`data/graphs/hotpotqa-kg.json` is committed, so `exp:hotpotqa:eval` runs without rebuilding the graph. `populate-hotpot-enhanced.ts` re-runs ingestion with the chunking/enrichment pipeline and writes `hotpotqa-kg-new.json`.

> **Model note.** The paper's numbers were produced with `llama-3.1-8b-instant` (extraction) and `llama-3.3-70b-versatile` (HotpotQA answering). The code now defaults to newer Groq models (see the next section). To reproduce the paper exactly, switch the model IDs back. Expect small differences in any case: LLM sampling is non-deterministic and hosted model versions change over time.

---

## npm scripts reference

| Script | Purpose | Needs API key |
|---|---|---|
| `npm run ingest <text\|file\|dir\|stats>` | Build a graph from text and save it to `data/kg-state.json` | ✓ |
| `npm run query [-- -q "…"] [-- --load file]` | Ask questions (interactive or single) | ✓ |
| `npm run demo` / `demo:medical` / `demo:temporal` | Offline demos: story graph, medical wrapper, temporal queries | – |
| `npm test` | Offline checks: GenericKG with medical/story schemas, schema rejection, WebNLG parser/evaluator | – |
| `npm run test:generic` | GenericKG across medical/story schemas + schema validation | – |
| `npm run test:entity` / `test:relationship` | Extractor agents | ✓ |
| `npm run test:query` | QueryAgent end-to-end | ✓ |
| `npm run test:integration` | Full populate → validate → query pipeline | ✓ |
| `npm run exp:*` | Benchmarks (see above) | ✓ |
| `npm run typecheck` / `build` | `tsc --noEmit` / compile to `dist/` | – |

Any file in `src/examples`, `src/tests` or `src/experiments` can be run directly with `npx tsx <path>`. The scripts in `src/debug/` are one-off diagnostics from HotpotQA tuning; they inspect specific entities in the saved graphs.

---

## Models, caching and rate limits

| Component | Model (file) |
|---|---|
| Entity & relationship extraction, population, edge prediction | `qwen/qwen3.6-27b` (`EntityExtractor.ts`, `RelationshipExtractor.ts`, `KGPopulator.ts`, `EdgePredictor.ts`) |
| Regex-assisted extraction (HotpotQA) | `llama-3.1-8b-instant` (`RegexEntityExtractor.ts`) |
| L3 semantic validation | `openai/gpt-oss-20b` (`SemanticValidator.ts`) |
| Question answering | `openai/gpt-oss-120b` (`QueryAgent.ts`) |
| Embeddings | `Xenova/all-MiniLM-L6-v2`, local (`RealVectorStore.ts`, `WebNLGEvaluator.ts`) |

The model ID is a constructor argument of `GroqLLM` (`src/llm/GroqLLM.ts`), so any Groq-hosted chat model can be swapped in. `GroqLLM` also:

- **rotates** across all keys in `GROQ_API_KEY` and **retries** on rate-limit errors;
- **caches** every response in `.groq_cache.json`, keyed by an MD5 of the request. Re-running an experiment replays from the cache for free. Delete the file to force fresh calls. It is git-ignored;
- **cleans** reasoning-model output: strips `<think>…</think>` blocks and recovers the JSON answer when a model puts it only in its reasoning trace.

---

## Performance

Measured in the paper on a 16 GB consumer laptop with the Groq free tier:

| Metric | Value |
|---|---|
| Ingestion of 100 BC5CDR abstracts | 26.4 min (~15.9 s per document) |
| Where ingestion time goes | LLM extraction ~60% · validation ~30% · graph insertion ~10% |
| Graph operations (insert / lookup) | O(1), in memory |
| Hybrid retrieval per query | 200–500 ms |
| API cost | $0 on the free tier; cached re-runs make no calls |

---

## Limitations and roadmap

**Current limitations**

- Recall is traded for precision (0.78 recall on BC5CDR). The main gaps are abbreviations, ambiguous entity boundaries and nested entities.
- Relation extraction is limited by vocabulary. Strict schemas reject valid but differently named predicates (BC5CDR relation F1 11.4%, WebNLG triple F1 11.8%).
- Bridge-type multi-hop questions remain hard (52.8%) when the linking fact sits in a paragraph that was never retrieved.
- Single machine and in-memory only. Snapshots are plain JSON.
- Temporal reasoning assumes linear, absolute time. Fuzzy dates ("circa 1950") and cyclic time are not supported.

**Planned**

- Automatic schema expansion and synonym mapping for predicates
- Domain dictionaries / abbreviation expansion to recover recall
- Full θ (validation threshold) × λ (retrieval weight) sensitivity sweep
- Pluggable persistent graph backends for production scale

---

## Documentation and citation

- [`docs/kg_rag_paper.tex`](docs/kg_rag_paper.tex): full paper with methodology, formal definitions, experiments and discussion.
- [`docs/TIBS2026_KG_RAG_Presentation.pptx`](docs/TIBS2026_KG_RAG_Presentation.pptx): conference presentation slides.

If you use this work, please cite:

```bibtex
@misc{kumar2026kgrag,
  title  = {Domain-Agnostic KG-RAG: A Lightweight Framework with LLM-Driven Ingestion
            and Temporal-Semantic Capabilities},
  author = {Kumar, Shivam and Saini, Dinesh Kumar},
  year   = {2026},
  howpublished = {\url{https://github.com/Ashborne-lab/KG_RAG}}
}
```

---

## License and author

Released under the **MIT License**. See [LICENSE](LICENSE).

Built by **Shivam Kumar** ([@Ashborne-lab](https://github.com/Ashborne-lab)), Dept. of IoT & Intelligent Systems, Manipal University Jaipur, under the supervision of Dr. Dinesh Kumar Saini.

**Built with:** [Groq](https://groq.com) (LLM inference) · [Graphology](https://graphology.github.io/) (graph engine) · [Transformers.js](https://github.com/xenova/transformers.js) (local embeddings) · Commander, Chalk, Ora (CLI). Inspired by work on GraphRAG and agentic RAG systems.

If this project helps you, a ⭐ on the repo is appreciated.
