/**
 * Parameter Sensitivity Analysis
 * Sweeps theta (minRelationshipStrength) from 0.5 to 0.9 on 50 WebNLG records.
 * Shows Precision/Recall/F1 trade-off at each threshold.
 * 
 * Usage: npx tsx src/experiments/parameter-sensitivity.ts
 */
import 'dotenv/config';
import { join } from 'path';
import { writeFileSync } from 'fs';
import { KGPopulator } from '../agents/KGPopulator.js';
import { createKG, loadSchema } from '../wrappers/GenericKG.js';
import { WebNLGParser } from '../datasets/WebNLGParser.js';
import { WebNLGEvaluator, type ExtractedTriple } from '../datasets/WebNLGEvaluator.js';

const SAMPLE_SIZE = 50;
const SEED = 42;
const THRESHOLDS = [0.5, 0.6, 0.7, 0.8, 0.9];
const DELAY_MS = 2000;

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function extractTriplesFromKG(snapshot: any): ExtractedTriple[] {
  const triples: ExtractedTriple[] = [];
  for (const edge of snapshot.edges || []) {
    const src = (snapshot.nodes || []).find((n: any) => n.id === edge.from);
    const tgt = (snapshot.nodes || []).find((n: any) => n.id === edge.to);
    if (src && tgt) {
      triples.push({
        subject: String(src.props?.name || src.id),
        predicate: edge.label || 'related_to',
        object: String(tgt.props?.name || tgt.id)
      });
    }
  }
  return triples;
}

async function main() {
  console.log('╔══════════════════════════════════════════════════════════╗');
  console.log('║    PARAMETER SENSITIVITY ANALYSIS (θ Sweep)             ║');
  console.log('╚══════════════════════════════════════════════════════════╝\n');

  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error('GROQ_API_KEY not found');

  // Load sample (same seed for consistency)
  console.log('[1/3] Loading WebNLG dataset...');
  const dataPath = join(process.cwd(), 'data', 'WebNLG', 'webNLG2020_train.csv');
  const allRecords = WebNLGParser.parseFile(dataPath);
  const sample = WebNLGParser.getRandomSample(allRecords, SAMPLE_SIZE, SEED);
  console.log(`   Sample: ${sample.length} records (seed=${SEED})\n`);

  const schema = loadSchema('webnlg');
  const results: Array<{
    theta: number;
    precision: number;
    recall: number;
    f1: number;
    totalExtracted: number;
    totalGold: number;
  }> = [];

  // Run sweep
  console.log('[2/3] Running θ sweep...\n');
  console.log('   θ     | Precision | Recall  | F1      | Extracted | Gold');
  console.log('   ------+-----------+---------+---------+-----------+-----');

  for (const theta of THRESHOLDS) {
    const extractedTriplesPerRecord = new Map<number, ExtractedTriple[]>();
    let success = 0;

    for (let i = 0; i < sample.length; i++) {
      const record = sample[i]!;
      process.stdout.write(`\r   θ=${theta} Processing ${i + 1}/${sample.length}...`);

      try {
        const kg = createKG('webnlg');
        const populator = new KGPopulator(apiKey, kg, schema);
        await populator.populateFromTextEnhanced(record.targetText, {
          minRelationshipStrength: theta,
          useChunking: false,         // Text is short, no chunking needed
          useContextualEnrichment: false,
          useRelationshipScoring: true,
          useContextualConvolution: false
        });

        const snapshot = kg.toJSON();
        const triples = extractTriplesFromKG(snapshot);
        extractedTriplesPerRecord.set(record.index, triples);
        success++;
      } catch {
        extractedTriplesPerRecord.set(record.index, []);
      }

      await sleep(DELAY_MS);
    }

    const evaluation = WebNLGEvaluator.evaluate(sample, extractedTriplesPerRecord);
    const m = evaluation.tripleMetrics;

    results.push({
      theta,
      precision: m.precision,
      recall: m.recall,
      f1: m.f1,
      totalExtracted: evaluation.totalExtractedTriples,
      totalGold: evaluation.totalGoldTriples
    });

    console.log(`\r   ${theta.toFixed(1)}   | ${(m.precision * 100).toFixed(2)}%   | ${(m.recall * 100).toFixed(2)}%  | ${(m.f1 * 100).toFixed(2)}%  | ${evaluation.totalExtractedTriples}         | ${evaluation.totalGoldTriples}`);
  }

  // Save CSV
  console.log('\n[3/3] Saving results...');
  const csvHeader = 'theta,precision,recall,f1,total_extracted,total_gold\n';
  const csvRows = results.map(r =>
    `${r.theta},${r.precision.toFixed(4)},${r.recall.toFixed(4)},${r.f1.toFixed(4)},${r.totalExtracted},${r.totalGold}`
  ).join('\n');
  const csvPath = join(process.cwd(), 'data', 'results', 'parameter-sensitivity.csv');
  writeFileSync(csvPath, csvHeader + csvRows);
  console.log(`   CSV: ${csvPath}`);

  // Save JSON
  const jsonPath = join(process.cwd(), 'data', 'results', 'parameter-sensitivity.json');
  writeFileSync(jsonPath, JSON.stringify({
    experiment: 'Parameter Sensitivity Analysis',
    parameter: 'minRelationshipStrength (θ)',
    sampleSize: SAMPLE_SIZE,
    seed: SEED,
    results,
    timestamp: new Date().toISOString()
  }, null, 2));
  console.log(`   JSON: ${jsonPath}`);

  console.log('\n╔══════════════════════════════════════════════════════════╗');
  console.log('║    PARAMETER SENSITIVITY COMPLETE                       ║');
  console.log('╚══════════════════════════════════════════════════════════╝');
}

main().catch(console.error);
