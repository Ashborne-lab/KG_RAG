import 'dotenv/config';
import { KGPopulator } from '../agents/KGPopulator.js';
import { createKG, loadSchema } from '../wrappers/GenericKG.js';

async function main() {
  console.log(' TESTING INTEGRATED SYSTEM\n');

  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error('GROQ_API_KEY not found');

  const schema = loadSchema('medical');
  const kg = createKG('medical');
  const populator = new KGPopulator(apiKey, kg, schema);

  // STEP 1: Populate graph

  console.log('📝 STEP 1: Populate Knowledge Graph\n');
 
  
  const text = `
    BRCA1 gene on chromosome 17 causes breast cancer and ovarian cancer.
    Olaparib treats breast cancer by inhibiting PARP protein.
    Tamoxifen also treats breast cancer but causes nausea.
    TP53 gene encodes p53 protein which regulates cell division.
  `;

  console.log('Processing text...\n');
  const stats = await populator.populateFromText(text);
  
  console.log(' Population Complete!\n');
  console.log(' Statistics:');
  console.log(`   Entities extracted: ${stats.totalEntities}`);
  console.log(`   Entities added: ${stats.addedEntities}`);
  console.log(`   Relationships extracted: ${stats.totalRelationships}`);
  console.log(`   Relationships added: ${stats.addedRelationships}`);
  console.log(`   Processing time: ${stats.processingTime.toFixed(2)}s\n`);

  console.log(' Entities by Type:');
  for (const [type, count] of Object.entries(stats.byType)) {
    console.log(`   ${type}: ${count}`);
  }
  console.log();

  console.log(' Relationships by Type:');
  for (const [type, count] of Object.entries(stats.byRelationType)) {
    console.log(`   ${type}: ${count}`);
  }
  console.log('\n');

  // STEP 2: Validate graph

  console.log('🔍 STEP 2: Semantic Validation (L1 + L2 + L3)\n');
 
  
  console.log('Running comprehensive validation...\n');
  const validation = await populator.validateGraph();
  
  console.log(` Validation Complete! (${validation.processingTime.toFixed(2)}s)\n`);
  console.log(`Overall: ${validation.valid ? '✅ VALID' : 'X INVALID'}\n`);
  
  console.log(' Breakdown:');
  console.log(`   L1 (Structure): ${validation.breakdown.structural.valid ? '✅' : 'X'}`);
  console.log(`   L2 (Schema): ${validation.breakdown.domainRules.valid ? '✅' : 'X'}`);
  console.log(`   L3 (LLM): ${validation.breakdown.semanticLLM.valid ? '✅' : 'X'}\n`);
  
  if (validation.errors.length > 0) {
    console.log(' Errors:');
    validation.errors.forEach((e: string) => console.log(`   - ${e}`));
    console.log();
  }
  
  if (validation.warnings.length > 0) {
    console.log('  Warnings:');
    validation.warnings.forEach((w: string) => console.log(`   - ${w}`));
    console.log();
  }

  // STEP 3: Hybrid retrieval
  
  console.log(' STEP 3: Hybrid Retrieval (Graph + Vector)');
  
  
  const retriever = await populator.createHybridRetriever();
  const snapshot = kg.toJSON();

  const queries = [
    { q: 'What treats breast cancer?', seeds: ['breast cancer'] },
    { q: 'BRCA1 relationships', seeds: ['BRCA1'] },
    { q: 'What genes cause diseases?', seeds: [] }
  ];

  for (const { q, seeds } of queries) {
    console.log(`Query: "${q}"`);
    
    // Find seed node IDs
    const seedIds = seeds
      .map(name => snapshot.nodes.find(n => 
        String(n.props.name).toLowerCase().includes(name.toLowerCase())
      )?.id)
      .filter(Boolean) as string[];

    const result = await retriever.retrieve(q, seedIds, { maxNodes: 5 });
    
    console.log(`   Method: ${result.method}`);
    console.log(`   Found: ${result.nodes.length} nodes, ${result.edges.length} edges`);
    console.log(`   Time: ${result.processingTime.toFixed(3)}s`);
    console.log(`   Top results:`);
    
    result.nodes.slice(0, 3).forEach((node: any) => {
      const score = result.scores.get(node.id) || 0;
      console.log(`     - ${node.props.name} (${node.label}) [score: ${score.toFixed(3)}]`);
    });
    console.log();
  }

  console.log('✅ INTEGRATED SYSTEM TEST COMPLETE!');
  
  

}

main().catch(console.error);
