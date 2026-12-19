/**
 * FAST semantic re-evaluation.
 * 
 * Strategy: Use the ORIGINAL 11-relation schema for extraction (matches cache),
 * but read original_type from edge props for evaluation (gets the LLM's actual predicate).
 * Then compare strict vs semantic matching.
 * 
 * Usage: npx tsx src/examples/webnlg-semantic-eval.ts
 */
import 'dotenv/config';
import { join } from 'path';
import { writeFileSync, existsSync, readFileSync } from 'fs';
import { KGPopulator } from '../agents/KGPopulator.js';
import { createKG } from '../wrappers/GenericKG.js';
import { WebNLGParser } from '../datasets/WebNLGParser.js';
import { WebNLGEvaluator, type ExtractedTriple } from '../datasets/WebNLGEvaluator.js';
import type { KGSchema } from '../types.js';

const SAMPLE_SIZE = 100;
const SEED = 42;
const SEMANTIC_THRESHOLD = 0.70;
const SNAPSHOTS_PATH = join(process.cwd(), 'data', 'results', 'webnlg-snapshots.json');

/**
 * Minimal schema that matches the CACHED prompts from the original run
 * (11 relation types, so prompt hashes will match the cache)
 */
const ORIGINAL_SCHEMA: KGSchema = {
  domain: 'webnlg',
  version: '1.0',
  description: 'Cross-domain schema for WebNLG dataset',
  entityTypes: [
    { name: 'Entity', requiredProps: ['name'], optionalProps: ['description', 'category'] },
    { name: 'Person', requiredProps: ['name'], optionalProps: ['birthDate', 'nationality', 'occupation'] },
    { name: 'Place', requiredProps: ['name'], optionalProps: ['country', 'region', 'coordinates'] },
    { name: 'Organization', requiredProps: ['name'], optionalProps: ['founded', 'headquarters', 'type'] },
    { name: 'Event', requiredProps: ['name'], optionalProps: ['date', 'location'] },
    { name: 'Concept', requiredProps: ['name'], optionalProps: ['definition', 'category'] },
    { name: 'Creative_Work', requiredProps: ['name'], optionalProps: ['creator', 'genre', 'year'] }
  ],
  relationTypes: [
    { name: 'related_to', fromTypes: ['Entity','Person','Place','Organization','Event','Concept','Creative_Work'], toTypes: ['Entity','Person','Place','Organization','Event','Concept','Creative_Work'], bidirectional: true },
    { name: 'located_in', fromTypes: ['Entity','Person','Place','Organization','Event'], toTypes: ['Place'], bidirectional: false },
    { name: 'part_of', fromTypes: ['Entity','Person','Place','Organization'], toTypes: ['Place','Organization','Concept'], bidirectional: false },
    { name: 'leader', fromTypes: ['Place','Organization'], toTypes: ['Person'], bidirectional: false },
    { name: 'country', fromTypes: ['Entity','Place','Organization'], toTypes: ['Place'], bidirectional: false },
    { name: 'operated_by', fromTypes: ['Entity','Organization'], toTypes: ['Organization','Person'], bidirectional: false },
    { name: 'serves', fromTypes: ['Entity','Organization'], toTypes: ['Place','Person'], bidirectional: false },
    { name: 'genre', fromTypes: ['Person','Creative_Work'], toTypes: ['Concept','Entity'], bidirectional: false },
    { name: 'origin', fromTypes: ['Person','Entity'], toTypes: ['Place'], bidirectional: false },
    { name: 'language', fromTypes: ['Place','Entity'], toTypes: ['Concept','Entity'], bidirectional: false },
    { name: 'has_property', fromTypes: ['Entity','Person','Place','Organization','Event','Concept','Creative_Work'], toTypes: ['Entity','Concept'], bidirectional: false }
  ],
  extractionExamples: [
    {
      text: 'Aarhus Airport serves the city of Aarhus, Denmark.',
      output: [
        { text: 'Aarhus Airport', type: 'Entity', properties: { name: 'Aarhus Airport', category: 'Airport' } },
        { text: 'Aarhus', type: 'Place', properties: { name: 'Aarhus', country: 'Denmark' } },
        { text: 'Denmark', type: 'Place', properties: { name: 'Denmark' } }
      ]
    }
  ]
};

function extractTriplesFromKG(snapshot: any): ExtractedTriple[] {
  const triples: ExtractedTriple[] = [];
  for (const edge of snapshot.edges || []) {
    const src = (snapshot.nodes || []).find((n: any) => n.id === edge.from);
    const tgt = (snapshot.nodes || []).find((n: any) => n.id === edge.to);
    if (src && tgt) {
      // KEY FIX: prefer original_type (the LLM's actual predicate)
      const predicate = edge.props?.original_type || edge.label || 'related_to';
      triples.push({
        subject: String(src.props?.name || src.label || src.id),
        predicate,
        object: String(tgt.props?.name || tgt.label || tgt.id)
      });
    }
  }
  return triples;
}

async function phase1(sample: any[], apiKey: string): Promise<Record<number, any>> {
  console.log('\n── PHASE 1: Extract KG snapshots (using cached LLM calls) ──\n');

  const snapshots: Record<number, any> = {};
  let success = 0;
  let cacheHits = 0;

  for (let i = 0; i < sample.length; i++) {
    const record = sample[i]!;
    process.stdout.write(`\r   Extracting ${i + 1}/${sample.length} (ok=${success})...`);

    try {
      const kg = createKG('webnlg');
      const populator = new KGPopulator(apiKey, kg, ORIGINAL_SCHEMA as any);
      await populator.populateFromText(record.targetText);
      snapshots[record.index] = kg.toJSON();
      success++;
    } catch (e: any) {
      snapshots[record.index] = { nodes: [], edges: [] };
      if (e?.message?.includes('429') || e?.message?.includes('rate')) {
        console.log(`\n   ⚠ Rate limited, waiting 10s...`);
        await new Promise(r => setTimeout(r, 10000));
      }
    }
  }

  writeFileSync(SNAPSHOTS_PATH, JSON.stringify(snapshots, null, 2));
  console.log(`\n   ✅ Saved ${success}/${sample.length} snapshots\n`);
  return snapshots;
}

async function phase2(sample: any[], snapshots: Record<number, any>) {
  console.log('── PHASE 2: Strict vs Semantic evaluation ──\n');

  const extractedTriplesPerRecord = new Map<number, ExtractedTriple[]>();
  let totalOriginalType = 0;
  let totalRelatedTo = 0;
  const predicateHistogram: Record<string, number> = {};

  for (const record of sample) {
    const snapshot = snapshots[record.index] || { nodes: [], edges: [] };
    const triples = extractTriplesFromKG(snapshot);
    extractedTriplesPerRecord.set(record.index, triples);

    for (const t of triples) {
      predicateHistogram[t.predicate] = (predicateHistogram[t.predicate] || 0) + 1;
      if (t.predicate === 'related_to') totalRelatedTo++;
      else totalOriginalType++;
    }
  }

  console.log(`   Predicate breakdown:`);
  console.log(`     Specific (original_type): ${totalOriginalType}`);
  console.log(`     Generic (related_to):     ${totalRelatedTo}`);
  console.log(`     Specificity rate:         ${(totalOriginalType / Math.max(1, totalOriginalType + totalRelatedTo) * 100).toFixed(1)}%`);

  // Show top extracted predicates
  const topPreds = Object.entries(predicateHistogram).sort((a, b) => b[1] - a[1]).slice(0, 15);
  console.log(`\n   Top extracted predicates:`);
  for (const [pred, count] of topPreds) {
    console.log(`     ${pred}: ${count}`);
  }

  console.log(`\n   Running semantic evaluation (threshold=${SEMANTIC_THRESHOLD})...`);
  const result = await WebNLGEvaluator.evaluateWithSemantics(
    sample, extractedTriplesPerRecord, SEMANTIC_THRESHOLD
  );

  console.log('\n   ┌──────────────────────────────────────────────────────┐');
  console.log('   │           STRICT vs SEMANTIC COMPARISON              │');
  console.log('   ├──────────────────────────────────────────────────────┤');
  console.log(`   │  STRICT  P=${(result.strictTripleMetrics.precision*100).toFixed(1)}%  R=${(result.strictTripleMetrics.recall*100).toFixed(1)}%  F1=${(result.strictTripleMetrics.f1*100).toFixed(1)}%`.padEnd(56) + '│');
  console.log(`   │  (TP=${result.strictTripleMetrics.truePositives} FP=${result.strictTripleMetrics.falsePositives} FN=${result.strictTripleMetrics.falseNegatives})`.padEnd(56) + '│');
  console.log('   ├──────────────────────────────────────────────────────┤');
  console.log(`   │  SEMANTIC P=${(result.semanticTripleMetrics.precision*100).toFixed(1)}%  R=${(result.semanticTripleMetrics.recall*100).toFixed(1)}%  F1=${(result.semanticTripleMetrics.f1*100).toFixed(1)}%`.padEnd(56) + '│');
  console.log(`   │  (TP=${result.semanticTripleMetrics.truePositives} FP=${result.semanticTripleMetrics.falsePositives} FN=${result.semanticTripleMetrics.falseNegatives})`.padEnd(56) + '│');
  console.log('   ├──────────────────────────────────────────────────────┤');
  console.log(`   │  ENTITY  P=${(result.entityMetrics.precision*100).toFixed(1)}%  R=${(result.entityMetrics.recall*100).toFixed(1)}%  F1=${(result.entityMetrics.f1*100).toFixed(1)}%`.padEnd(56) + '│');
  console.log('   └──────────────────────────────────────────────────────┘');

  const improvement = result.semanticTripleMetrics.f1 - result.strictTripleMetrics.f1;
  console.log(`\n   📈 Semantic F1 improvement: +${(improvement * 100).toFixed(2)}pp`);

  // Save
  const output = {
    experiment: 'WebNLG Semantic Evaluation (original_type + cosine sim)',
    model: 'llama-3.1-8b-instant (Groq) + all-MiniLM-L6-v2',
    sampleSize: SAMPLE_SIZE, seed: SEED,
    semanticThreshold: SEMANTIC_THRESHOLD,
    predicateBreakdown: {
      specificPredicates: totalOriginalType,
      genericRelatedTo: totalRelatedTo,
      specificityRate: totalOriginalType / Math.max(1, totalOriginalType + totalRelatedTo),
      topExtractedPredicates: topPreds
    },
    strictTripleMetrics: result.strictTripleMetrics,
    semanticTripleMetrics: result.semanticTripleMetrics,
    entityMetrics: result.entityMetrics,
    totalGoldTriples: result.totalGoldTriples,
    totalExtractedTriples: result.totalExtractedTriples,
    f1Improvement: improvement,
    timestamp: new Date().toISOString()
  };

  writeFileSync(join(process.cwd(), 'data', 'results', 'webnlg-semantic-results.json'),
    JSON.stringify(output, null, 2));
  console.log(`   Results saved to: data/results/webnlg-semantic-results.json`);
}

async function main() {
  console.log('╔══════════════════════════════════════════════════════════╗');
  console.log('║  WEBNLG SEMANTIC EVALUATION (original_type + cosine)    ║');
  console.log('╚══════════════════════════════════════════════════════════╝');

  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error('GROQ_API_KEY not found');

  const dataPath = join(process.cwd(), 'data', 'WebNLG', 'webNLG2020_train.csv');
  const allRecords = WebNLGParser.parseFile(dataPath);
  const sample = WebNLGParser.getRandomSample(allRecords, SAMPLE_SIZE, SEED);
  console.log(`\n   Sample: ${sample.length} records (seed=${SEED})`);

  let snapshots: Record<number, any>;
  if (existsSync(SNAPSHOTS_PATH)) {
    console.log(`   ✅ Found saved snapshots, skipping Phase 1.`);
    snapshots = JSON.parse(readFileSync(SNAPSHOTS_PATH, 'utf-8'));
  } else {
    snapshots = await phase1(sample, apiKey);
  }

  await phase2(sample, snapshots);

  console.log('\n╔══════════════════════════════════════════════════════════╗');
  console.log('║  COMPLETE                                              ║');
  console.log('╚══════════════════════════════════════════════════════════╝');
}

main().catch(console.error);
