import 'dotenv/config';
import { join } from 'path';
import { KGPopulator } from '../agents/KGPopulator.js';
import { createKG, loadSchema } from '../wrappers/GenericKG.js';
import { HotpotQAParser } from '../datasets/HotpotQAParser.js';
import { writeFileSync } from 'fs';
import { RegexEntityExtractor } from '../agents/RegexEntityExtractor.js';
async function main() {
  console.log('HOTPOTQA KNOWLEDGE GRAPH CONSTRUCTION\n');
  console.log('='.repeat(60));

  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error('GROQ_API_KEY not found');

  // Load HotpotQA schema
  console.log('Loading HotpotQA schema...');
const schema = loadSchema('hotpotqa');
const kg = createKG('hotpotqa', 'hybrid');
const entityExtractor = new RegexEntityExtractor(apiKey, schema);  
console.log('\n  Clearing old entity extraction cache...');
const cacheStats = entityExtractor.getCacheStats();
console.log(`   Cache before: ${cacheStats.hits} hits, ${cacheStats.misses} misses`);
const populator = new KGPopulator(apiKey, kg, schema, entityExtractor);  

  // Parse HotpotQA dataset
  const dataPath = join(process.cwd(), 'data', 'hotpotqa', 'hotpot_dev_distractor_v1.json');
  console.log(`\nParsing dataset: ${dataPath}`);
  
  const questions = HotpotQAParser.parseFile(dataPath);
  console.log(`Parsed ${questions.length} questions\n`);

  // Process subset (first 50 questions for KG construction)
  const subset = questions.slice(0,50);// till 0-50 got 74% accuracy.
  console.log(`Building KG from ${subset.length} questions...\n`);

  let totalStats = {
    totalEntities: 0,
    addedEntities: 0,
    totalRelationships: 0,
    addedRelationships: 0,
    processingTime: 0
  };

  const startTime = Date.now();

  for (let i = 0; i < subset.length; i++) {
    const q = subset[i]!;
    
    process.stdout.write(`\rProcessing ${i + 1}/${subset.length}: ${q.id}`);
    
    // Extract context text
    const contextText = HotpotQAParser.getContextText(q);
    
   
  const stats = await populator.populateFromTextEnhanced(contextText, {
  useContextualConvolution: true, 
  useChunking: true
});

    
    totalStats.totalEntities += stats.totalEntities;
    totalStats.addedEntities += stats.addedEntities;
    totalStats.totalRelationships += stats.totalRelationships;
    totalStats.addedRelationships += stats.addedRelationships;
    totalStats.processingTime += stats.processingTime;
  }

  console.log('\n\n' + '='.repeat(60));
  console.log('KG CONSTRUCTION COMPLETE\n');

  console.log('STATISTICS:');
  console.log(`  Questions processed: ${subset.length}`);
  console.log(`  Total entities extracted: ${totalStats.totalEntities}`);
  console.log(`  Entities added to KG: ${totalStats.addedEntities}`);
  console.log(`  Total relationships extracted: ${totalStats.totalRelationships}`);
  console.log(`  Relationships added to KG: ${totalStats.addedRelationships}`);
  console.log(`  Total processing time: ${totalStats.processingTime.toFixed(2)}s`);
  console.log(`  Avg per question: ${(totalStats.processingTime / subset.length).toFixed(2)}s\n`);


  const kgPath = join(process.cwd(), 'data', 'graphs', 'hotpotqa-kg.json');
  const snapshot = kg.toJSON();
  writeFileSync(kgPath, JSON.stringify(snapshot, null, 2));
  console.log(`Knowledge graph saved to: ${kgPath}`);
  console.log(`  Total nodes: ${snapshot.nodes.length}`);
  console.log(`  Total edges: ${snapshot.edges.length}\n`);

  console.log('='.repeat(60));
  console.log('HOTPOTQA KG CONSTRUCTION COMPLETE!\n');
}

main().catch(console.error);
