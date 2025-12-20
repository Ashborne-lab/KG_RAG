# KG-RAG: Domain-Agnostic Knowledge Graph System

A TypeScript-based knowledge graph construction and retrieval system that works across different domains without hardcoding domain-specific logic.

## Why This Exists

Most knowledge graph systems are tightly coupled to a specific domain (medical, legal, etc.) or require frameworks like LangChain and graph databases like Neo4j. This project takes a different approach:

- **No framework dependencies** - Pure TypeScript, runs locally
- **Schema-driven** - Add a new domain by creating a JSON schema file
- **Validation at multiple levels** - Structural, schema-based, and LLM-powered semantic checks
- **Hybrid retrieval** - Combines graph traversal with semantic search

Built as part of research on biomedical text mining (BC5CDR dataset) and domain-agnostic RAG systems.

## What It Does

```
Input: "BRCA1 gene mutations increase breast cancer risk. Olaparib treats BRCA-mutated cancers."

System extracts:
  - Entities: BRCA1 (Gene), breast cancer (Disease), Olaparib (Drug)
  - Relationships: BRCA1 --causes--> breast cancer, Olaparib --treats--> breast cancer

Query: "What treats breast cancer?"
Answer: "Olaparib treats breast cancer by targeting BRCA1 mutations."
```

Works with medical documents, legal texts, story narratives, or any structured domain you define.

## Setup

**Requirements**: Node.js 18+, npm

```bash
git clone https://github.com/Ashborne-lab/KG_RAG.git
cd KG_RAG
npm install
```

**Get a free API key** from [Groq Console](https://console.groq.com) (no credit card needed).

Create `.env`:
```
GROQ_API_KEY=gsk_your_key_here
```

That's it. No Docker, no database servers, no complicated setup.

## Basic Usage

### Ingest a document

```bash
npm run ingest file data/sample/medical-sample.txt
```

This extracts entities and relationships, validates them against the schema, and builds the graph.

### Query the graph

```bash
npm run query
```

Then type questions:
```
> What treats breast cancer?
> What genes cause diseases?
> Tell me about BRCA1
```

Press `Ctrl+C` to exit.

## How Schemas Work

Instead of writing separate code for each domain (medical, legal, story), you define the domain structure in JSON.

Example: `src/schemas/medical-schema.json`

```json
{
  "domain": "medical",
  "entityTypes": [
    { "name": "Gene", "requiredProps": ["name"] },
    { "name": "Disease", "requiredProps": ["name"] },
    { "name": "Drug", "requiredProps": ["name"] }
  ],
  "relationTypes": [
    {
      "name": "causes",
      "fromTypes": ["Gene"],
      "toTypes": ["Disease"]
    },
    {
      "name": "treats",
      "fromTypes": ["Drug"],
      "toTypes": ["Disease"]
    }
  ]
}
```

Now the system knows: "Genes can cause Diseases, Drugs can treat Diseases."

**To add a new domain**, just create a new schema file. No code changes needed.

## Validation (The Unique Part)

Most systems do basic type checking. This project uses **three levels**:

**L1 - Structural**: Are all nodes and edges valid? Do required properties exist?

**L2 - Schema**: Does "Gene treats Disease" match the schema rules?

**L3 - Semantic**: Does the LLM detect contradictions? (e.g., "Drug X treats AND causes the same disease")

Example output:
```
✅ L1 (Structure): Valid
✅ L2 (Schema): Valid
✅ L3 (LLM): Valid

⚠️ Warnings:
  - Relationship between 'TP53' and 'p53' could be more explicit (they're the same thing)
```

## CLI Commands

### Ingest

```bash
# Single file
npm run ingest file path/to/doc.txt

# Entire directory
npm run ingest dir path/to/docs --recursive

# Use specific schema
npm run ingest file doc.txt --schema legal

# Show graph statistics
npm run ingest stats
```

### Query

```bash
# Interactive mode (keep asking questions)
npm run query

# Single question
npm run query -q "What treats breast cancer?"

# Use specific schema
npm run query --schema story
```

## Using It Programmatically

### Build a knowledge graph

```typescript
import { KGPopulator } from './agents/KGPopulator.js';
import { createKG, loadSchema } from './wrappers/GenericKG.js';

const schema = loadSchema('medical');
const kg = createKG('medical');
const populator = new KGPopulator(apiKey, kg, schema);

const text = "BRCA1 mutations cause breast cancer.";
const stats = await populator.populateFromText(text);

console.log(`Added ${stats.entitiesAdded} entities, ${stats.relationshipsAdded} relationships`);
```

### Query it

```typescript
import { QueryAgent } from './agents/QueryAgent.js';

const agent = new QueryAgent(apiKey, kg, schema);
const result = await agent.query("What causes breast cancer?");

console.log(result.answer);
console.log(`Confidence: ${result.confidence}`);
```

### Validate it

```typescript
import { SemanticValidator } from './agents/SemanticValidator.js';

const validator = new SemanticValidator(apiKey);
const snapshot = kg.toJSON();
const result = await validator.validateAll(snapshot, schema);

if (!result.valid) {
  console.log("Errors:", result.errors);
}
```

## Performance Notes

Tested on a mid-range laptop with Groq's free tier (Llama 3.1 70B):

- Entity extraction: ~0.5s per document
- Relationship extraction: ~0.8s per document  
- Query response: ~0.3-0.5s
- Full validation (L1+L2+L3): ~0.4s

The system is fast because it runs locally (no Neo4j server) and uses an efficient in-memory graph structure.

## Project Structure

```
src/
├── agents/              # LLM-powered components
│   ├── EntityExtractor.ts
│   ├── RelationshipExtractor.ts
│   ├── KGPopulator.ts
│   ├── QueryAgent.ts
│   ├── SemanticValidator.ts
│   └── HybridRetriever.ts
├── wrappers/
│   └── GenericKG.ts     # Domain-agnostic graph wrapper
├── schemas/             # Domain definitions (JSON)
│   ├── medical-schema.json
│   ├── story-schema.json
│   └── dag-schema.json
├── cli/                 # Command-line tools
│   ├── ingest.ts
│   └── query.ts
├── GraphEngine.ts       # Core graph data structure
└── Schema.ts            # Schema validation logic
```

## Tech Stack

- **TypeScript** - Type safety without boilerplate
- **Graphology** - Fast in-memory graph library
- **Groq** - Free LLM API (Llama 3.1, no rate limits on free tier)
- **Commander** - CLI argument parsing
- **Chalk + Ora** - Pretty terminal output

No LangChain, no Neo4j, no vector databases (yet - embeddings support coming).

## Comparison to Traditional Approaches

| Feature | LangChain + Neo4j | This Project |
|---------|-------------------|--------------|
| Setup complexity | High (Docker, API keys, Neo4j server) | Low (npm install) |
| Domain flexibility | Hardcoded per domain | JSON schema file |
| Validation | Basic type constraints | 3-level (structure + schema + LLM) |
| Dependencies | Many (LangChain, Neo4j driver, OpenAI SDK) | Few (Groq SDK, Graphology) |
| Cost | $$$ (Neo4j hosting, OpenAI API) | Free (Groq free tier) |
| Portability | Tied to Neo4j | JSON snapshots, runs anywhere |

## Research Context

This project was built for:
- Biomedical text mining (BC5CDR dataset integration)
- Multi-hop question answering evaluation
- Comparing graph-based vs vector-based RAG systems

If you're writing a paper on knowledge graphs or RAG systems, this codebase demonstrates:
- Schema-driven domain agnosticism (not just claimed, actually implemented)
- Multi-level validation framework
- Hybrid retrieval without vendor lock-in

## Limitations & Future Work

**Current limitations:**
- Vector embeddings not yet integrated (using keyword search as placeholder)
- No temporal queries (coming: time-aware event tracking)
- Single-machine only (no distributed graph support)

**Planned features:**
- Embedding support for true semantic search
- Temporal reasoning ("what happened before/after X?")
- Multi-hop QA benchmarking (HotpotQA-style)
- BC5CDR dataset integration for biomedical NLP

## License

MIT License - See LICENSE file for details

## Author

Built by **Shivam kumar** as an  research project on domain-agnostic knowledge graph systems.

**Contact**: [kumarshivam42712@gmail.com]  
**Project Duration**: December 2025
