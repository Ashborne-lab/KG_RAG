import 'dotenv/config';
import { HybridRetriever } from '../agents/HybridRetriever.js';
import { MedicalKG } from '../wrappers/medical/MedicalKG.js';
import { MockVectorStore } from '../kg-rag/MockVectorStore.js';
import type { RetrievalResult } from '../agents/HybridRetriever.js';

const explain = (r: RetrievalResult): string =>
  `${r.method}: ${r.nodes.length} nodes, ${r.edges.length} edges (${r.processingTime}ms)\n` +
  r.nodes.map(n => `  ${(r.scores.get(n.id) ?? 0).toFixed(3)}  [${n.label}] ${String(n.props.name ?? n.id)}`).join('\n');

async function testHybridRetriever() {
  console.log('\n🔍 TESTING HYBRID RETRIEVER\n');
  console.log('════════════════════════════════════════════════════════════\n');

  const kg = new MedicalKG();
  const vectorStore = new MockVectorStore();

  // Build medical knowledge graph
  console.log('Building medical knowledge graph...\n');
  
  const brca1 = kg.addGene({ name: 'BRCA1', chromosome: '17', function: 'DNA repair' });
  const brca2 = kg.addGene({ name: 'BRCA2', chromosome: '13', function: 'DNA repair' });
  
  const brca1Protein = kg.addProtein({ name: 'BRCA1 Protein', function: 'DNA damage response' });
  
  const breastCancer = kg.addDisease({ 
    name: 'Breast Cancer', 
    type: 'cancer', 
    symptoms: ['Lump', 'Pain'], 
    prevalence: 'high' 
  });
  
  const ovarianCancer = kg.addDisease({
    name: 'Ovarian Cancer',
    type: 'cancer',
    symptoms: ['Bloating', 'Pelvic pain'],
    prevalence: 'medium'
  });
  
  const olaparib = kg.addDrug({ 
    name: 'Olaparib', 
    type: 'PARP inhibitor', 
    dosage: '300mg', 
    sideEffects: ['Nausea'], 
    fdaApproved: true 
  });
  
  const tamoxifen = kg.addDrug({
    name: 'Tamoxifen',
    type: 'Hormone therapy',
    dosage: '20mg',
    sideEffects: ['Hot flashes'],
    fdaApproved: true
  });

  // Add relationships
  kg.getEngine().createEdge({ from: brca1, to: brca1Protein, label: 'encodes', props: {} });
  kg.getEngine().createEdge({ from: brca1, to: breastCancer, label: 'associated_with', props: {} });
  kg.getEngine().createEdge({ from: brca1, to: ovarianCancer, label: 'associated_with', props: {} });
  kg.getEngine().createEdge({ from: brca2, to: breastCancer, label: 'associated_with', props: {} });
  kg.getEngine().createEdge({ from: olaparib, to: breastCancer, label: 'treats', props: {} });
  kg.getEngine().createEdge({ from: olaparib, to: ovarianCancer, label: 'treats', props: {} });
  kg.getEngine().createEdge({ from: tamoxifen, to: breastCancer, label: 'treats', props: {} });

  const snapshot = kg.getEngine().toJSON();
  console.log(`Graph built: ${snapshot.nodes.length} nodes, ${snapshot.edges.length} edges\n`);

  // Populate vector store
  console.log('Populating vector store with text descriptions...\n');
  
  vectorStore.addDocument(brca1, 'BRCA1 is a tumor suppressor gene involved in DNA repair', { type: 'Gene' });
  vectorStore.addDocument(brca2, 'BRCA2 gene mutations increase breast cancer risk', { type: 'Gene' });
  vectorStore.addDocument(breastCancer, 'Breast cancer is a malignant tumor that develops in breast tissue', { type: 'Disease' });
  vectorStore.addDocument(ovarianCancer, 'Ovarian cancer affects the ovaries and is often detected late', { type: 'Disease' });
  vectorStore.addDocument(olaparib, 'Olaparib is a PARP inhibitor used to treat BRCA-mutated cancers', { type: 'Drug' });
  vectorStore.addDocument(tamoxifen, 'Tamoxifen blocks estrogen receptors in breast cancer treatment', { type: 'Drug' });

  console.log('Vector store populated\n');
  console.log('════════════════════════════════════════════════════════════\n');

  // Initialize retriever
  const retriever = new HybridRetriever(kg.getEngine(), vectorStore);

  // TEST 1: Graph-only retrieval
  console.log('TEST 1: GRAPH-BASED RETRIEVAL\n');
  console.log('   Query: "What treats breast cancer?"\n');
  console.log('   Seed nodes: [Breast Cancer]\n');
  
  const graphResult = await retriever.retrieve(
    'What treats breast cancer?',
    [breastCancer],
    { graphWeight: 1.0, vectorWeight: 0.0, maxNodes: 10 }
  );
  
  console.log(explain(graphResult));
  console.log('════════════════════════════════════════════════════════════\n');

  // TEST 2: Vector-only retrieval
  console.log('TEST 2: VECTOR-BASED RETRIEVAL\n');
  console.log('   Query: "BRCA mutations and cancer"\n');
  console.log('   Seed nodes: [] (no seeds, pure vector search)\n');
  
  const vectorResult = await retriever.retrieve(
    'BRCA mutations and cancer',
    [],
    { graphWeight: 0.0, vectorWeight: 1.0, maxNodes: 10 }
  );
  
  console.log(explain(vectorResult));
  console.log('════════════════════════════════════════════════════════════\n');

  // TEST 3: Hybrid retrieval (THE MAGIC!)
  console.log('TEST 3: HYBRID RETRIEVAL (Graph + Vector)\n');
  console.log('   Query: "BRCA1 treatment options"\n');
  console.log('   Seed nodes: [BRCA1]\n');
  console.log('   Weights: 50% graph + 50% vector\n');
  
  const hybridResult = await retriever.retrieve(
    'BRCA1 treatment options',
    [brca1],
    { 
      graphWeight: 0.5, 
      vectorWeight: 0.5, 
      maxNodes: 10,
      graphDepth: 2 
    }
  );
  
  console.log(explain(hybridResult));
  
  console.log('\n   DETAILED RESULTS:');
  console.log(`      Found: ${hybridResult.nodes.length} nodes, ${hybridResult.edges.length} edges`);
  console.log(`      Method: ${hybridResult.method}`);
  console.log(`      Time: ${hybridResult.processingTime.toFixed(3)}s\n`);
  
  console.log('\n   ALL NODES (sorted by relevance):');
  for (const node of hybridResult.nodes) {
    const score = hybridResult.scores.get(node.id) || 0;
    console.log(`      ${score.toFixed(3)} - ${node.props.name} (${node.label})`);
  }
  
  console.log('\n════════════════════════════════════════════════════════════');
  console.log('HYBRID RETRIEVER TEST COMPLETE!\n');
  console.log('KEY INSIGHT: Hybrid combines structural graph connections');
  console.log('   with semantic similarity for better retrieval!\n');
}

testHybridRetriever().catch(console.error);
