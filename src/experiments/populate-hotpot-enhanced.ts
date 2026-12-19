import 'dotenv/config';
import { join } from 'path';
import { readFileSync, writeFileSync, existsSync } from 'fs';
import { KGPopulator } from '../agents/KGPopulator.js';
import { GenericKG } from '../wrappers/GenericKG.js';
import { HotpotQAParser } from '../datasets/HotpotQAParser.js';
import type { Schema } from '../Schema.js';
import type { GraphSnapshot } from '../types.js';

// --- CONFIGURATION ---
const DATASET_PATH = join(process.cwd(), 'data', 'hotpotqa', 'hotpot_dev_distractor_v1.json');

// 1. Define separate paths for Reading and Writing
const INPUT_KG_PATH = join(process.cwd(), 'data', 'graphs', 'hotpotqa-kg.json');       // Read from here (84k lines)
const OUTPUT_KG_PATH = join(process.cwd(), 'data', 'graphs', 'hotpotqa-kg-new.json');  // Write to here (New file)

const QUESTIONS_TO_PROCESS = 50; 

// Define a broad schema for Open Domain (HotpotQA)
const OPEN_SCHEMA: Schema = {
  domain: "open_domain",
  version: "1.0",
  description: "HotpotQA Open Domain Schema",
  entityTypes: [
    { name: "Person", requiredProps: ["name"] },
    { name: "Organization", requiredProps: ["name"] },
    { name: "Location", requiredProps: ["name"] },
    { name: "Work", requiredProps: ["title"] }, 
    { name: "Event", requiredProps: ["name"] },
    { name: "Concept", requiredProps: ["name"] },
    { name: "Date", requiredProps: ["value"] },
    { name: "Entity", requiredProps: ["name"] } // Fallback generic type
  ],
  relationTypes: [
    { name: "related_to", fromTypes: ["any"], toTypes: ["any"] },
    { name: "located_in", fromTypes: ["any"], toTypes: ["Location"] },
    { name: "created_by", fromTypes: ["Work"], toTypes: ["Person", "Organization"] },
    { name: "part_of", fromTypes: ["any"], toTypes: ["any"] },
    { name: "happened_on", fromTypes: ["Event"], toTypes: ["Date"] }
  ]
};

// --- HELPER: Hydrate KG from Snapshot ---
function hydrateKG(kg: GenericKG, snapshot: GraphSnapshot) {
    const engine = kg as any; // Cast to access internal storage
    
    // Check if underlying storage exists (common in GraphEngine implementations)
    if (engine.nodes && typeof engine.nodes.set === 'function') {
        snapshot.nodes.forEach(n => engine.nodes.set(n.id, n));
    }
    
    if (engine.edges && Array.isArray(engine.edges)) {
        snapshot.edges.forEach((e: any) => engine.edges.push(e));
    }
    
    console.log(`💧 Hydrated Graph: ${snapshot.nodes.length} nodes, ${snapshot.edges.length} edges loaded into memory.`);
}

async function main() {
  console.log('🚀 STARTING ENHANCED POPULATION FOR HOTPOTQA');
  console.log('===========================================');

  const apiKeys = process.env.GROQ_API_KEY!;
  if (!apiKeys) throw new Error("Missing GROQ_API_KEY");

  // 1. Initialize GenericKG with SCHEMA
  const kg = new GenericKG(OPEN_SCHEMA, { mode: 'dynamic' });

  // 2. Load Existing Data from INPUT Path
  if (existsSync(INPUT_KG_PATH)) {
    console.log(`📂 Reading existing JSON from: ${INPUT_KG_PATH}`);
    const raw = readFileSync(INPUT_KG_PATH, 'utf-8');
    const kgData: GraphSnapshot = JSON.parse(raw);
    
    // Inject existing data into the KG instance
    hydrateKG(kg, kgData);
  } else {
    console.log(`⚠️ Input file not found at ${INPUT_KG_PATH}. Starting with empty graph.`);
  }

  // 3. Initialize Populator
  const populator = new KGPopulator(apiKeys, kg, OPEN_SCHEMA);

  // 4. Load Questions
  console.log(`📄 Parsing Dataset: ${DATASET_PATH}`);
  const questions = HotpotQAParser.parseFile(DATASET_PATH).slice(0, QUESTIONS_TO_PROCESS);

  console.log(`\n🧠 Processing context for ${questions.length} questions...`);

  // 5. Process Loop
  for (let i = 0; i < questions.length; i++) {
    const q = questions[i];
    if (!q) continue; // Safety check

    console.log(`\n[${i + 1}/${questions.length}] Processing Context for: "${q.question.substring(0, 50)}..."`);

    // Extract text facts
    const contextText = HotpotQAParser.getContextText(q);

    // Populate
    await populator.populateFromTextEnhanced(contextText, {
      useChunking: false, 
      useContextualEnrichment: true, 
      useRelationshipScoring: false, // Keep disabled for speed
      useContextualConvolution: false, 
      minRelationshipStrength: 0.6 
    });
    
    // Auto-save every 5 questions to the NEW Output path
    if ((i + 1) % 5 === 0) {
        saveGraph(kg);
    }
  }

  // 6. Final Save
  saveGraph(kg);
  console.log('\n🎉 Population Complete!');
}

function saveGraph(kg: GenericKG) {
    const json = kg.toJSON();
    // FIX: Write to the OUTPUT path instead of overwriting the input
    writeFileSync(OUTPUT_KG_PATH, JSON.stringify(json, null, 2));
    console.log(`💾 Graph Saved to ${OUTPUT_KG_PATH}: ${json.nodes.length} nodes, ${json.edges.length} edges`);
}

main().catch(console.error);