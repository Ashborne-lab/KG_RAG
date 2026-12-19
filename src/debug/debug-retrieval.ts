import 'dotenv/config';
import { join } from 'path';
import { readFileSync } from 'fs';
import { GenericKG } from '../wrappers/GenericKG.js';
import { RealVectorStore } from '../kg-rag/RealVectorStore.js';
import type { Schema } from '../Schema.js';

const KG_PATH = join(process.cwd(), 'data', 'graphs', 'hotpotqa-kg-new.json');

const OPEN_SCHEMA: Schema = {
  domain: "open_domain",
  version: "1.0",
  description: "Debug Schema",
  entityTypes: [{ name: "Entity", requiredProps: ["name"] }],
  relationTypes: [{ name: "related_to", fromTypes: ["any"], toTypes: ["any"] }]
};

async function main() {
  console.log('🔍 DIAGNOSING RETRIEVAL PIPELINE');
  console.log('================================');

  // 1. Load File
  console.log(`\n1. Reading File: ${KG_PATH}`);
  const rawData = readFileSync(KG_PATH, 'utf-8');
  const snapshot = JSON.parse(rawData);
  console.log(`   ✅ File JSON contains ${snapshot.nodes.length} nodes.`);

  // 2. Check Data Integrity (Crucial!)
  console.log(`\n2. Checking Data Integrity (First 3 Nodes):`);
  snapshot.nodes.slice(0, 3).forEach((n: any, i: number) => {
      console.log(`   [${i}] ID: "${n.id}" | Name: "${n.props.name}" | Label: "${n.label}"`);
  });

  // Check specifically for Scott Derrickson
  const scott = snapshot.nodes.find((n: any) => n.props.name?.includes("Scott Derrickson"));
  if (scott) console.log(`   ✅ FOUND IN JSON: "${scott.props.name}" (ID: ${scott.id})`);
  else console.error(`   ❌ MISSING IN JSON: "Scott Derrickson" not found in file!`);

  // 3. Hydrate Graph Engine
  console.log(`\n3. Hydrating In-Memory Graph...`);
  const kg = new GenericKG(OPEN_SCHEMA, { mode: 'dynamic' });
  const engine = kg as any;
  
  // Force injection logic (same as your eval script)
  if (engine.nodes && typeof engine.nodes.set === 'function') {
      snapshot.nodes.forEach((n: any) => engine.nodes.set(n.id, n));
  } else {
      // Fallback
      snapshot.nodes.forEach((n: any) => { try { kg.createNode(n) } catch {} });
  }

  const memorySnapshot = kg.toJSON();
  console.log(`   📊 Graph Memory now has ${memorySnapshot.nodes.length} nodes.`);

  // 4. Test Vector Store
  console.log(`\n4. Building Vector Store...`);
  const vectorStore = new RealVectorStore();
  await vectorStore.initialize();

  let docsAdded = 0;
  for (const node of memorySnapshot.nodes) {
      const text = `${node.props.name} (${node.label})`;
      await vectorStore.addDocument(node.id, text, { type: node.label });
      docsAdded++;
  }
  console.log(`   ✅ Added ${docsAdded} documents to Vector Store.`);

  // 5. Test Retrieval
  const query = "Scott Derrickson";
  console.log(`\n5. Testing Retrieval for "${query}"...`);
  
  // A. Search Vector Store
  try {
      const vectorResults = await vectorStore.search(query, undefined, 5);
      console.log(`   🔍 Vector Search Results: ${vectorResults.length} matches`);
      vectorResults.forEach(r => console.log(`      - Score: ${r.score.toFixed(2)} | ID: ${r.nodeId}`));
  } catch (e) {
      console.error(`   ❌ Vector Search CRASHED:`, e);
  }

  // B. Test Fuzzy Match (Logic from Agent)
  const foundNodes = [];
  for (const node of memorySnapshot.nodes) {
      if (String(node.props.name).toLowerCase().includes(query.toLowerCase())) {
          foundNodes.push(node);
      }
  }
  console.log(`   🔍 Fuzzy Match Results: ${foundNodes.length} matches`);
  foundNodes.forEach(n => console.log(`      - Found: ${n.props.name}`));

  console.log('\n================================');
}

main().catch(console.error);