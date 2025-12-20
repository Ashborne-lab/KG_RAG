import 'dotenv/config';
import { KGPopulator } from '../agents/KGPopulator.js';
import { QueryAgent } from '../agents/QueryAgent.js';
import { createKG, loadSchema } from '../wrappers/GenericKG.js';

async function main() {
  console.log('🧪 TESTING QUERY AGENT WITH HYBRID RETRIEVAL\n');

  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error('GROQ_API_KEY not found');

  const schema = loadSchema('medical');
  const kg = createKG('medical');

  // Populate KG
  console.log('📝 Populating Knowledge Graph...\n');
  const populator = new KGPopulator(apiKey, kg, schema);
  
  const text = `
    BRCA1 gene on chromosome 17 causes breast cancer and ovarian cancer.
    Olaparib treats breast cancer by inhibiting PARP protein.
    Tamoxifen also treats breast cancer.
    TP53 gene encodes p53 protein which regulates cell division.
    Aspirin treats pain and inflammation.
  `;

  await populator.populateFromText(text);
  console.log('✅ KG populated!\n');

  // Create QueryAgent
  const queryAgent = new QueryAgent(apiKey, kg, schema);

  // Test queries
  const questions = [
    'What treats breast cancer?',
    'What does BRCA1 cause?',
    'What does TP53 encode?',
    'Tell me about Olaparib'
  ];

  console.log('═══════════════════════════════════════════════════\n');

  for (const question of questions) {
    const result = await queryAgent.query(question);
    
    console.log('═══════════════════════════════════════════════════');
    console.log(`❓ Query: "${result.query}"`);
    console.log(`💬 Answer: ${result.answer}`);
    console.log(`📊 Confidence: ${(result.confidence * 100).toFixed(1)}%`);
    console.log(`🔍 Method: ${result.retrievalMethod}`);
    console.log(`⏱️  Time: ${result.processingTime.toFixed(2)}s`);
    console.log(`🎯 Entities: ${result.entities.join(', ')}`);
    console.log(`📈 Graph: ${result.subGraph.nodes.length} nodes, ${result.subGraph.edges.length} edges`);
    console.log('═══════════════════════════════════════════════════\n');
  }

  console.log('✅ QUERY AGENT WITH HYBRID RETRIEVAL WORKING!\n');
}

main().catch(console.error);
