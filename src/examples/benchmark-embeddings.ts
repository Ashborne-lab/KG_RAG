import { createKG } from '../wrappers/GenericKG.js';
import { QueryAgent } from '../agents/QueryAgent.js';
import { RealVectorStore } from '../kg-rag/RealVectorStore.js';
import { MockVectorStore } from '../kg-rag/MockVectorStore.js';
import { HybridRetriever } from '../agents/HybridRetriever.js';
import { HotpotQAParser } from '../datasets/HotpotQAParser.js';
import { join } from 'path';

async function benchmarkEmbeddings() {
  console.log(' EMBEDDING COMPARISON BENCHMARK\n');
  console.log('='.repeat(60));
  
  const groqKey = process.env.GROQ_API_KEY!;
  const kg = createKG('medical');
  
  // Example  test data
  const gene1 = kg.addEntity('Gene', { name: 'BRCA1', function: 'DNA repair' });
  const gene2 = kg.addEntity('Gene', { name: 'TP53', function: 'Tumor suppressor' });
  const disease1 = kg.addEntity('Disease', { name: 'Breast Cancer' });
  const disease2 = kg.addEntity('Disease', { name: 'Lung Cancer' });
  
  kg.addRelationship('associated_with', gene1, disease1);
  kg.addRelationship('associated_with', gene2, disease1);
  kg.addRelationship('associated_with', gene2, disease2);
  
  //  queries
  const testQueries = [
    'What genes are related to breast cancer?',
    'DNA repair mechanisms',
    'Tumor suppressor genes',
    'Cancer-associated genes'
  ];
  
  console.log('\n TEST 1: MockVectorStore (Keyword Matching)\n');
  const mockStore = new MockVectorStore();
  const snapshot = kg.toJSON();
  for (const node of snapshot.nodes) {
    const text = `${node.props.name} ${JSON.stringify(node.props)}`;
    mockStore.addDocument(node.id, text, { type: node.label });
  }
  
  for (const query of testQueries) {
    const results = mockStore.search(query, undefined, 3);
    console.log(`Q: "${query}"`);
    console.log(`Results: ${results.length} (scores: ${results.map(r => r.score.toFixed(2)).join(', ')})`);
  }
  
  console.log('\n TEST 2: RealVectorStore (Semantic Embeddings)\n');
  const realStore = new RealVectorStore();
  await realStore.initialize(); 
  
  for (const node of snapshot.nodes) {
    const text = `${node.props.name} ${JSON.stringify(node.props)}`;
    await realStore.addDocument(node.id, text, { type: node.label });
  }
  
  for (const query of testQueries) {
    const results = await realStore.search(query, undefined, 3);
    console.log(`Q: "${query}"`);
    console.log(`Results: ${results.length} (scores: ${results.map(r => r.score.toFixed(2)).join(', ')})`);
    results.forEach(r => {
      const node = snapshot.nodes.find(n => n.id === r.nodeId);
      console.log(`  → ${node?.props.name} (score: ${r.score.toFixed(3)})`);
    });
  }
  
  console.log('\n Benchmark complete!\n');
  console.log(' OBSERVATIONS:');
  console.log('  - MockVectorStore: Exact keyword matching');
  console.log('  - RealVectorStore: Understands semantic meaning');
  console.log('  - Real embeddings find related concepts (e.g., "repair" → "BRCA1")');
}

benchmarkEmbeddings();
