# KG-RAG: Agentic Knowledge Graph Construction for RAG Systems

> Build and query knowledge graphs from raw text using a small set of specialized LLM agents.

**License**: MIT | **TypeScript 5.0+** | **Node.js 20+**

---

## What This Project Does

This repo turns unstructured text into a **validated knowledge graph**, then lets you ask questions over that graph using natural language.

Pipeline in one sentence:

> Text → Entities → Relationships → Schema-validated Knowledge Graph → Hybrid Retrieval → Answer

No LangChain, no Neo4j server, no paid APIs required. It runs locally with a free Groq API key.

---

## Core Features

- **Agentic ingestion pipeline**  
  Separate agents for:
  - entity extraction  
  - relationship extraction  
  - graph population  

- **Automatic graph construction**  
  - Reads plain text  
  - Extracts entities and relationships  
  - Builds a typed knowledge graph using a schema

- **Schema-driven, domain-agnostic design**  
  - Domains (medical, story, DAG, etc.) are defined in JSON schemas  
  - New domain = new schema file, no new TypeScript wrappers

- **Multi-level validation**  
  - L1: structural checks  
  - L2: schema/rule checks  
  - L3: LLM-based semantic sanity checks

- **Hybrid retrieval (Graph + Semantic)**  
  - Graph traversal for structure-aware queries  
  - Semantic scoring for ranking

- **Natural language Q&A**  
  - Ask "What treats breast cancer?" instead of writing Cypher

- **Zero cost to run**  
  - Uses Groq's free Llama 3.1 endpoint

---

## Quick Start

### 1. Install

```bash
git clone https://github.com/Ashborne-lab/KG_RAG.git
cd KG_RAG
npm install
```

### 2. Set up API key

Get a free key at https://console.groq.com, then create `.env`:

```
GROQ_API_KEY=your_key_here
```

### 3. Ingest documents

Single file:

```bash
npm run ingest file data/sample/medical-sample.txt
```

From raw text:

```bash
npm run ingest text "BRCA1 gene mutations cause breast cancer. Olaparib treats BRCA1-mutated cancers."
```

Show graph stats:

```bash
npm run ingest stats
```

### 4. Query the graph

Interactive mode:

```bash
npm run query
```

Example questions:

```
> What treats breast cancer?
> What causes ovarian cancer?
> Tell me about BRCA1
```

Single question:

```bash
npm run query -- -q "What treats breast cancer?"
```

---

## Architecture

High-level flow:

```
Plain Text
  ↓
EntityExtractor Agent
  ↓
RelationshipExtractor Agent
  ↓
KGPopulator Agent
  ↓
GenericKG (schema-driven Knowledge Graph)
  ↓
HybridRetriever (graph + semantic scoring)
  ↓
QueryAgent (RAG-style interface)
  ↓
Answer
```

Key idea: **agents are thin**, the real "intelligence" lives in the schema, graph engine, and validation logic.

---

## Project Structure

Current layout:

```
src/
├── agents/
│   ├── EntityExtractor.ts        # LLM-based entity extraction
│   ├── RelationshipExtractor.ts  # LLM-based relation extraction
│   ├── KGPopulator.ts            # Orchestrates ingestion into KG
│   ├── QueryAgent.ts             # Natural language Q&A over the KG
│   ├── SemanticValidator.ts      # L1/L2/L3 validation
│   └── HybridRetriever.ts        # Graph + semantic retrieval
├── wrappers/
│   └── GenericKG.ts              # Domain-agnostic KG wrapper
├── schemas/
│   ├── medical-schema.json       # Medical domain
│   ├── story-schema.json         # Story domain
│   └── dag-schema.json           # DAG/Workflow domain
├── cli/
│   ├── ingest.ts                 # CLI for ingestion
│   └── query.ts                  # CLI for querying
├── GraphEngine.ts                # Core in-memory graph engine
└── Schema.ts                     # Schema types + validator
```

> Older hardcoded wrappers like `MedicalKG` / `StoryGraphEngine` are being replaced by `GenericKG` + JSON schemas.

---

## Usage Examples

### Example 1: Build a medical knowledge graph

```typescript
import { KGPopulator } from './agents/KGPopulator.js';
import { createKG, loadSchema } from './wrappers/GenericKG.js';

const apiKey = process.env.GROQ_API_KEY!;
const schema = loadSchema('medical');
const kg = createKG('medical');
const populator = new KGPopulator(apiKey, kg, schema);

const text =
  "BRCA1 gene mutations increase breast cancer risk. " +
  "Olaparib treats breast cancer by inhibiting PARP enzyme.";

await populator.populateFromText(text);

console.log(kg.getStats());
```

### Example 2: Ask questions over the graph

```typescript
import { QueryAgent } from './agents/QueryAgent.js';

const agent = new QueryAgent(process.env.GROQ_API_KEY!, kg, schema);
const result = await agent.query("What treats breast cancer?");

console.log(result.answer);
// e.g., "Olaparib treats breast cancer by targeting BRCA1-related pathways."
console.log(`Confidence: ${result.confidence}`);
```

---

## Performance

On a typical laptop with Groq free tier (Llama 3.1):

| Metric                          | Value         |
|---------------------------------|--------------|
| Entity extraction               | ~0.5 s/doc   |
| Relationship extraction         | ~0.8 s/doc   |
| Query response                  | ~0.3–0.5 s   |
| Full validation (L1/L2/L3)      | ~0.4 s       |
| API cost                        | $0.00        |

Numbers vary with document size and network latency. The pipeline is designed to stay under a couple of seconds end-to-end for normal documents.

---

## Development

Run targeted tests:

```bash
npm run test:entity         # Entity extraction
npm run test:relationship   # Relationship extraction
npm run test:query          # Query agent
npm run test:integration    # Full pipeline
```

Run example/demo scripts:

```bash
npm run demo
```

---

## License

MIT License – see LICENSE for details.

---

## Acknowledgments

- Uses Groq for fast LLM inference
- Graph storage powered by Graphology
- Inspired by recent work on GraphRAG and agentic RAG systems

---

## Contact

GitHub: @Ashborne-lab

If this project helps you, a star on the repo means a lot.
