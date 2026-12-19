import 'dotenv/config';
import { createKG, loadSchema } from '../wrappers/GenericKG.js';
import { KGPopulator } from '../agents/KGPopulator.js';
import { QueryAgent } from '../agents/QueryAgent.js';

async function testQueryAgent() {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    console.error(`GROQ_API_KEY NOT FOUND`);
    return;
  }

  console.log('Building Knowledge Graph');
  
  // Use GenericKG with medical schema
  const schema = loadSchema('medical');
  const kg = createKG('medical');
  const populator = new KGPopulator(apiKey, kg, schema);

  const documents = [
    `The BRCA1 gene on chromosome 17 encodes a tumor suppressor protein.
     Mutations in BRCA1 cause breast cancer and ovarian cancer.`,
    
    `PARP inhibitors like Olaparib treat breast cancer by inhibiting PARP enzyme.
     Common side effects include fatigue and nausea.`,
    
    `TP53 gene mutations are associated with lung cancer.
     The TP53 protein regulates cell cycle.`,
    
    `Aspirin treats inflammation by inhibiting COX-2 enzyme.
     Metformin treats Type 2 Diabetes.`
  ];

  console.log(`Loading ${documents.length} documents into kg..\n`);

  for (const doc of documents) {
    await populator.populateFromText(doc);
  }

  const stats = populator.getKGStats();
  console.log('Knowledge Graph ready!');
  console.log(`Nodes: ${stats.totalNodes}`);
  console.log(`Edges: ${stats.totalEdges}`);
  console.log('='.repeat(60) + '\n');

  // Pass schema to QueryAgent
  const queryAgent = new QueryAgent(apiKey, kg, schema);

  console.log('Testing natural language queries\n');
  
  const testQueries = [
    'What treats breast cancer?',
    'What causes ovarian cancer?',
    'What are the side effects of Olaparib?',
    'What does the BRCA1 gene do?',
    'How does Aspirin work?'
  ];

  for (const query of testQueries) {
    console.log(`\n${'='.repeat(60)}`);
    console.log(`QUERY ${testQueries.indexOf(query) + 1}/${testQueries.length}`);
    console.log('='.repeat(60));

    const result = await queryAgent.query(query);

    console.log(`\n${'RESULT'.padEnd(20)}`);
    console.log(`Question: ${result.query}`);
    console.log(`\nAnswer: ${result.answer}`);
    console.log(`\nConfidence: ${(result.confidence * 100).toFixed(1)}%`);
    console.log(`Processing time: ${result.processingTime.toFixed(2)}s`);
    console.log(`\nEntities found: ${result.entities.join(', ')}`);
    console.log(`Graph context: ${result.subGraph.nodes.length} nodes, ${result.subGraph.edges.length} edges`);
  }

  console.log(`\n${'='.repeat(60)}`);
  console.log('\nQuery Agent testing complete!\n');
  console.log('You now have a COMPLETE Agentic RAG system!\n');
}

testQueryAgent();
