/**
 * WebNLG Cross-Domain Evaluation
 * Tests the GenericKG pipeline on 400 WebNLG records across 15+ domains.
 * 
 * Usage: npx tsx src/experiments/webnlg-evaluation.ts
 */
import 'dotenv/config';
import { join } from 'path';
import { writeFileSync } from 'fs';
import { KGPopulator } from '../agents/KGPopulator.js';
import { createKG, loadSchema } from '../wrappers/GenericKG.js';
import { WebNLGParser } from '../datasets/WebNLGParser.js';
import { WebNLGEvaluator, type ExtractedTriple } from '../datasets/WebNLGEvaluator.js';

const SAMPLE_SIZE = 100;
const SEED = 42;
const DELAY_MS = 2000; // Delay between API calls to avoid rate limits

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Extract triples from a KG snapshot
 */
function extractTriplesFromKG(snapshot: any): ExtractedTriple[] {
  const triples: ExtractedTriple[] = [];
  
  for (const edge of snapshot.edges || []) {
    const sourceNode = (snapshot.nodes || []).find((n: any) => n.id === edge.from);
    const targetNode = (snapshot.nodes || []).find((n: any) => n.id === edge.to);
    
    if (sourceNode && targetNode) {
      // CRITICAL: prefer original_type (the LLM's actual predicate)
      // over edge.label (which may be collapsed to "related_to" by schema)
      const predicate = edge.props?.original_type || edge.label || 'related_to';
      triples.push({
        subject: String(sourceNode.props?.name || sourceNode.label || sourceNode.id),
        predicate,
        object: String(targetNode.props?.name || targetNode.label || targetNode.id)
      });
    }
  }
  
  return triples;
}

async function main() {
  console.log('╔══════════════════════════════════════════════════════════╗');
  console.log('║    WEBNLG CROSS-DOMAIN EVALUATION                      ║');
  console.log('╚══════════════════════════════════════════════════════════╝\n');

  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error('GROQ_API_KEY not found in .env file');

  // --- Step 1: Load and sample WebNLG data ---
  console.log('[1/4] Loading WebNLG dataset...');
  const dataPath = join(process.cwd(), 'data', 'WebNLG', 'webNLG2020_train.csv');
  const allRecords = WebNLGParser.parseFile(dataPath);
  console.log(`   Total records: ${allRecords.length}`);

  const sample = WebNLGParser.getRandomSample(allRecords, SAMPLE_SIZE, SEED);
  console.log(`   Sample size: ${sample.length} (seed=${SEED})`);

  // Show domain diversity
  const domainStats = WebNLGParser.getDomainStats(sample);
  const topPredicates = Object.entries(domainStats)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10);
  console.log(`   Top predicates: ${topPredicates.map(([p, c]) => `${p}(${c})`).join(', ')}\n`);

  // --- Step 2: Run GenericKG pipeline on each record ---
  console.log('[2/4] Running GenericKG pipeline...');
  const schema = loadSchema('webnlg');
  const extractedTriplesPerRecord = new Map<number, ExtractedTriple[]>();

  let successCount = 0;
  let failCount = 0;
  let totalExtractionTime = 0;
  const startTime = Date.now();

  for (let i = 0; i < sample.length; i++) {
    const record = sample[i]!;
    const recordStart = Date.now();
    
    process.stdout.write(`\r   Processing ${i + 1}/${sample.length} (success=${successCount}, fail=${failCount})`);
    
    try {
      // Create fresh KG for each record (isolated evaluation)
      const kg = createKG('webnlg');
      const populator = new KGPopulator(apiKey, kg, schema);

      // Feed the natural language sentence to the pipeline
      await populator.populateFromText(record.targetText);

      // Extract triples from the populated KG
      const snapshot = kg.toJSON();
      const extractedTriples = extractTriplesFromKG(snapshot);
      extractedTriplesPerRecord.set(record.index, extractedTriples);

      successCount++;
      totalExtractionTime += (Date.now() - recordStart) / 1000;
    } catch (error: any) {
      failCount++;
      extractedTriplesPerRecord.set(record.index, []);
      
      // On rate limit error, increase delay
      if (error?.message?.includes('429') || error?.message?.includes('rate')) {
        console.log(`\n   ⚠ Rate limited at record ${i + 1}, waiting 10s...`);
        await sleep(10000);
      }
    }
    
    // Delay between API calls
    if (i < sample.length - 1) {
      await sleep(DELAY_MS);
    }
  }

  const totalTime = (Date.now() - startTime) / 1000;
  console.log(`\n   Done! Processed ${successCount}/${sample.length} records in ${totalTime.toFixed(1)}s\n`);

  // --- Step 3: Evaluate against gold standard ---
  console.log('[3/4] Evaluating against gold standard...');
  const evaluation = WebNLGEvaluator.evaluate(sample, extractedTriplesPerRecord);
  evaluation.totalTime = totalTime;

  console.log('\n   TRIPLE-LEVEL METRICS:');
  console.log(`     Precision: ${(evaluation.tripleMetrics.precision * 100).toFixed(2)}%`);
  console.log(`     Recall:    ${(evaluation.tripleMetrics.recall * 100).toFixed(2)}%`);
  console.log(`     F1-Score:  ${(evaluation.tripleMetrics.f1 * 100).toFixed(2)}%`);
  console.log(`     TP=${evaluation.tripleMetrics.truePositives} FP=${evaluation.tripleMetrics.falsePositives} FN=${evaluation.tripleMetrics.falseNegatives}`);

  console.log('\n   ENTITY-LEVEL METRICS:');
  console.log(`     Precision: ${(evaluation.entityMetrics.precision * 100).toFixed(2)}%`);
  console.log(`     Recall:    ${(evaluation.entityMetrics.recall * 100).toFixed(2)}%`);
  console.log(`     F1-Score:  ${(evaluation.entityMetrics.f1 * 100).toFixed(2)}%`);
  console.log(`     TP=${evaluation.entityMetrics.truePositives} FP=${evaluation.entityMetrics.falsePositives} FN=${evaluation.entityMetrics.falseNegatives}`);

  console.log(`\n   Records processed: ${evaluation.recordsProcessed}`);
  console.log(`   Gold triples:     ${evaluation.totalGoldTriples}`);
  console.log(`   Extracted triples: ${evaluation.totalExtractedTriples}`);
  console.log(`   Avg extraction time: ${(totalExtractionTime / successCount).toFixed(2)}s/record\n`);

  // --- Step 4: Save results ---
  console.log('[4/4] Saving results...');

  // Save detailed results
  const results = {
    experiment: 'WebNLG Cross-Domain Evaluation',
    model: 'llama-3.1-8b-instant (Groq)',
    sampleSize: SAMPLE_SIZE,
    seed: SEED,
    successfulExtractions: successCount,
    failedExtractions: failCount,
    tripleMetrics: evaluation.tripleMetrics,
    entityMetrics: evaluation.entityMetrics,
    totalGoldTriples: evaluation.totalGoldTriples,
    totalExtractedTriples: evaluation.totalExtractedTriples,
    totalTimeSeconds: totalTime,
    avgTimePerRecord: totalExtractionTime / Math.max(successCount, 1),
    domainDiversity: topPredicates,
    timestamp: new Date().toISOString()
  };

  const resultsPath = join(process.cwd(), 'data', 'results', 'webnlg-results.json');
  writeFileSync(resultsPath, JSON.stringify(results, null, 2));
  console.log(`   Results: ${resultsPath}`);

  // Save KG snapshot (from last successful extraction as example)
  const sampleKG = createKG('webnlg');
  const samplePop = new KGPopulator(apiKey, sampleKG, schema);
  try {
    await samplePop.populateFromText(sample[0]!.targetText);
    const kgPath = join(process.cwd(), 'data', 'graphs', 'webnlg-kg-sample.json');
    writeFileSync(kgPath, JSON.stringify(sampleKG.toJSON(), null, 2));
    console.log(`   Sample KG: ${kgPath}`);
  } catch { /* ignore */ }

  console.log('\n╔══════════════════════════════════════════════════════════╗');
  console.log('║    EVALUATION COMPLETE                                  ║');
  console.log('╚══════════════════════════════════════════════════════════╝');
}

main().catch(console.error);
