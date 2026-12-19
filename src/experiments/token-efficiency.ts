/**
 * Token Efficiency & Architectural Defense Analysis
 * Demonstrates the L1→L2→L3 validation layering and its impact on API calls.
 * 
 * Usage: npx tsx src/experiments/token-efficiency.ts
 */
import 'dotenv/config';
import { join } from 'path';
import { writeFileSync } from 'fs';
import { KGPopulator } from '../agents/KGPopulator.js';
import { SemanticValidator } from '../agents/SemanticValidator.js';
import { createKG, loadSchema } from '../wrappers/GenericKG.js';
import { WebNLGParser } from '../datasets/WebNLGParser.js';
import type { ExtractedTriple } from '../datasets/WebNLGEvaluator.js';

const SAMPLE_SIZE = 50;
const SEED = 42;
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
  console.log('║    TOKEN EFFICIENCY & ARCHITECTURAL DEFENSE             ║');
  console.log('╚══════════════════════════════════════════════════════════╝\n');

  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error('GROQ_API_KEY not found');

  // Load data
  console.log('[1/4] Loading WebNLG subset...');
  const dataPath = join(process.cwd(), 'data', 'WebNLG', 'webNLG2020_train.csv');
  const allRecords = WebNLGParser.parseFile(dataPath);
  const sample = WebNLGParser.getRandomSample(allRecords, SAMPLE_SIZE, SEED);
  console.log(`   Sample: ${sample.length} records\n`);

  const schema = loadSchema('webnlg');
  const validator = new SemanticValidator(apiKey);

  let totalRecords = 0;
  let l1Rejections = 0;
  let l2Rejections = 0;
  let l3Calls = 0;
  let l3Rejections = 0;
  let l3Catches: string[] = [];  // Record concrete examples
  let totalExtractionApiCalls = 0;  // Entity + Relationship extraction calls
  let totalL3ApiCalls = 0;

  // Tracking validation stats
  const perRecordStats: Array<{
    index: number;
    text: string;
    nodes: number;
    edges: number;
    l1Pass: boolean;
    l2Pass: boolean;
    l3Pass: boolean;
    l1Errors: string[];
    l2Errors: string[];
    l3Errors: string[];
  }> = [];

  console.log('[2/4] Processing records through full L1→L2→L3 pipeline...\n');

  for (let i = 0; i < sample.length; i++) {
    const record = sample[i]!;
    process.stdout.write(`\r   Processing ${i + 1}/${sample.length}`);
    totalRecords++;

    try {
      // Step A: Extract entities + relationships (2 API calls per record)
      const kg = createKG('webnlg');
      const populator = new KGPopulator(apiKey, kg, schema);
      await populator.populateFromText(record.targetText);
      totalExtractionApiCalls += 2;  // Entity extraction + Relationship extraction

      const snapshot = kg.toJSON();
      
      // Step B: L1 - Structural validation (LOCAL, no API call)
      const l1Result = SemanticValidator.validateStructure(snapshot);
      const l1Pass = l1Result.valid;
      
      if (!l1Pass) {
        l1Rejections++;
        perRecordStats.push({
          index: record.index,
          text: record.targetText.substring(0, 60),
          nodes: snapshot.nodes.length,
          edges: snapshot.edges.length,
          l1Pass: false,
          l2Pass: false,
          l3Pass: false,
          l1Errors: l1Result.errors,
          l2Errors: [],
          l3Errors: []
        });
        await sleep(DELAY_MS);
        continue;
      }

      // Step C: L2 - Domain rules (LOCAL, no API call)
      const l2Result = SemanticValidator.ValiateDomainRules(snapshot, schema as any);
      const l2Pass = l2Result.valid;
      
      if (!l2Pass) {
        l2Rejections++;
        perRecordStats.push({
          index: record.index,
          text: record.targetText.substring(0, 60),
          nodes: snapshot.nodes.length,
          edges: snapshot.edges.length,
          l1Pass: true,
          l2Pass: false,
          l3Pass: false,
          l1Errors: [],
          l2Errors: l2Result.errors,
          l3Errors: []
        });
        await sleep(DELAY_MS);
        continue;
      }

      // Step D: L3 - LLM semantic validation (API CALL)
      l3Calls++;
      totalL3ApiCalls++;
      const l3Result = await validator.validateSemantics(snapshot, 'webnlg');
      const l3Pass = l3Result.valid;

      if (!l3Pass) {
        l3Rejections++;
        l3Catches.push(`Record ${record.index}: "${record.targetText.substring(0, 60)}" → ${l3Result.errors.join('; ')}`);
      }

      perRecordStats.push({
        index: record.index,
        text: record.targetText.substring(0, 60),
        nodes: snapshot.nodes.length,
        edges: snapshot.edges.length,
        l1Pass: true,
        l2Pass: true,
        l3Pass,
        l1Errors: [],
        l2Errors: [],
        l3Errors: l3Result.errors
      });

    } catch (error: any) {
      if (error?.message?.includes('429') || error?.message?.includes('rate')) {
        console.log(`\n   ⚠ Rate limited, waiting 10s...`);
        await sleep(10000);
      }
    }

    await sleep(DELAY_MS);
  }

  // Calculate efficiency stats
  const l1l2Filtered = l1Rejections + l2Rejections;
  const l3ReductionPercent = totalRecords > 0 ? (l1l2Filtered / totalRecords) * 100 : 0;
  const totalApiCallsWithL3ForAll = totalExtractionApiCalls + totalRecords;  // If L3 called on every record
  const actualTotalApiCalls = totalExtractionApiCalls + totalL3ApiCalls;
  const apiCallSavingsPercent = totalApiCallsWithL3ForAll > 0
    ? ((totalApiCallsWithL3ForAll - actualTotalApiCalls) / totalApiCallsWithL3ForAll) * 100
    : 0;

  // Print results
  console.log('\n\n[3/4] RESULTS\n');
  console.log('   VALIDATION LAYER BREAKDOWN:');
  console.log(`     Total records processed:      ${totalRecords}`);
  console.log(`     L1 structural rejections:     ${l1Rejections} (${(l1Rejections / totalRecords * 100).toFixed(1)}%)`);
  console.log(`     L2 domain rule rejections:    ${l2Rejections} (${(l2Rejections / totalRecords * 100).toFixed(1)}%)`);
  console.log(`     Records reaching L3 (LLM):    ${l3Calls} (${(l3Calls / totalRecords * 100).toFixed(1)}%)`);
  console.log(`     L3 semantic rejections:        ${l3Rejections}`);
  console.log(`     L1+L2 filtering rate:         ${l3ReductionPercent.toFixed(1)}%`);

  console.log('\n   TOKEN EFFICIENCY:');
  console.log(`     Extraction API calls:         ${totalExtractionApiCalls} (2 per record)`);
  console.log(`     L3 validation API calls:      ${totalL3ApiCalls}`);
  console.log(`     If L3 called on ALL records:  ${totalApiCallsWithL3ForAll}`);
  console.log(`     Actual total API calls:        ${actualTotalApiCalls}`);
  console.log(`     API call savings:             ${apiCallSavingsPercent.toFixed(1)}%`);

  if (l3Catches.length > 0) {
    console.log('\n   CONCRETE L3 CONTRADICTION CATCHES:');
    for (const c of l3Catches.slice(0, 5)) {
      console.log(`     • ${c}`);
    }
  }

  // Save results
  console.log('\n[4/4] Saving results...');
  const output = {
    experiment: 'Token Efficiency & Architectural Defense',
    sampleSize: SAMPLE_SIZE,
    seed: SEED,
    validationBreakdown: {
      totalRecords,
      l1Rejections,
      l2Rejections,
      l3Calls,
      l3Rejections,
      l1l2FilteringRate: l3ReductionPercent
    },
    tokenEfficiency: {
      extractionApiCalls: totalExtractionApiCalls,
      l3ValidationApiCalls: totalL3ApiCalls,
      hypotheticalApiCalls: totalApiCallsWithL3ForAll,
      actualApiCalls: actualTotalApiCalls,
      apiCallSavingsPercent
    },
    l3ConcreteExamples: l3Catches.slice(0, 10),
    perRecordStats: perRecordStats.slice(0, 20),  // First 20 for inspection
    timestamp: new Date().toISOString()
  };

  const outPath = join(process.cwd(), 'data', 'results', 'token-efficiency.json');
  writeFileSync(outPath, JSON.stringify(output, null, 2));
  console.log(`   Results: ${outPath}`);

  console.log('\n╔══════════════════════════════════════════════════════════╗');
  console.log('║    TOKEN EFFICIENCY ANALYSIS COMPLETE                   ║');
  console.log('╚══════════════════════════════════════════════════════════╝');
}

main().catch(console.error);
