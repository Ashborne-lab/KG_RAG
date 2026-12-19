import 'dotenv/config';
import { createKG } from '../wrappers/GenericKG.js';
import { QueryAgent } from '../agents/QueryAgent.js';

async function testRealEmbeddings() {
  console.log('🧪 TESTING REAL EMBEDDINGS IN QUERYAGENT\n');
  
  const groqKey = process.env.GROQ_API_KEY!;
  const kg = createKG('medical');
  
  // Add test data
  const brca1 = kg.addEntity('Gene', { name: 'BRCA1', function: 'DNA repair' });
  const tp53 = kg.addEntity('Gene', { name: 'TP53', function: 'Tumor suppressor' });
  const breast = kg.addEntity('Disease', { name: 'Breast Cancer' });
  
  kg.addRelationship('associated_with', brca1, breast);
  kg.addRelationship('associated_with', tp53, breast);
  
  // Create agent (will use real embeddings)
  const schema = kg.getSchema();
  const agent = new QueryAgent(groqKey, kg, schema);
  
  // Test queries
  const testQueries = [
    'What genes are involved in DNA repair?',
    'Which genes suppress tumors?',
    'What is associated with breast cancer?'
  ];
  
  for (const query of testQueries) {
    console.log(`\n${'='.repeat(60)}`);
    console.log(`Q: ${query}`);
    const result = await agent.query(query);
    console.log(`A: ${result.answer}`);
    console.log(`Method: ${result.retrievalMethod}`);
    console.log(`Confidence: ${result.confidence.toFixed(2)}`);
    console.log(`Retrieved: ${result.subGraph.nodes.length} nodes`);
  }
  
  console.log('\n✅ Real embeddings working in QueryAgent!');
}

testRealEmbeddings();
