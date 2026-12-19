/**
 * Baseline LLM Comparison for WebNLG
 * Sends raw text to LLM without schema enforcement or validation layers.
 * Compares against the same gold standard as webnlg-evaluation.ts.
 * 
 * Usage: npx tsx src/experiments/baseline-webnlg.ts
 */
import 'dotenv/config';
import { join } from 'path';
import { writeFileSync } from 'fs';
import { GroqLLM } from '../llm/GroqLLM.js';
import { WebNLGParser } from '../datasets/WebNLGParser.js';
import { WebNLGEvaluator, type ExtractedTriple } from '../datasets/WebNLGEvaluator.js';

const SAMPLE_SIZE = 100;
const SEED = 42;  // Same seed as webnlg-evaluation.ts for fair comparison
const DELAY_MS = 2000;

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Parse LLM JSON response into triples
 */
function parseLLMResponse(response: string): ExtractedTriple[] {
  try {
    // Try to extract JSON from the response
    let jsonStr = response;

    // Handle markdown-wrapped JSON
    const jsonMatch = response.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (jsonMatch) {
      jsonStr = jsonMatch[1]!;
    }

    // Try to find array in the response
    const arrayMatch = jsonStr.match(/\[[\s\S]*\]/);
    if (arrayMatch) {
      jsonStr = arrayMatch[0];
    }

    const parsed = JSON.parse(jsonStr);
    const triples: ExtractedTriple[] = [];

    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (item.subject && item.predicate && item.object) {
          triples.push({
            subject: String(item.subject),
            predicate: String(item.predicate),
            object: String(item.object)
          });
        } else if (item.s && item.p && item.o) {
          triples.push({
            subject: String(item.s),
            predicate: String(item.p),
            object: String(item.o)
          });
        }
      }
    }

    return triples;
  } catch {
    return [];
  }
}

async function main() {
  console.log('╔══════════════════════════════════════════════════════════╗');
  console.log('║    BASELINE LLM COMPARISON - WEBNLG                    ║');
  console.log('╚══════════════════════════════════════════════════════════╝\n');

  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error('GROQ_API_KEY not found');

  const llm = new GroqLLM([apiKey], 'llama-3.1-8b-instant');

  // Load same sample as the GenericKG evaluation
  console.log('[1/3] Loading WebNLG dataset...');
  const dataPath = join(process.cwd(), 'data', 'WebNLG', 'webNLG2020_train.csv');
  const allRecords = WebNLGParser.parseFile(dataPath);
  const sample = WebNLGParser.getRandomSample(allRecords, SAMPLE_SIZE, SEED);
  console.log(`   Sample size: ${sample.length} (seed=${SEED})\n`);

  // Run raw LLM extraction
  console.log('[2/3] Running raw LLM extraction (no schema/no validation)...');
  const extractedTriplesPerRecord = new Map<number, ExtractedTriple[]>();
  let successCount = 0;
  let failCount = 0;
  let parseFailCount = 0;
  const startTime = Date.now();

  for (let i = 0; i < sample.length; i++) {
    const record = sample[i]!;
    process.stdout.write(`\r   Processing ${i + 1}/${sample.length} (ok=${successCount}, fail=${failCount}, badParse=${parseFailCount})`);

    try {
      const response = await llm.chat([
        {
          role: 'system',
          content: 'You are a knowledge graph extraction assistant. Extract all factual triples from the given text. Return ONLY a JSON array of objects with "subject", "predicate", and "object" fields. No explanation.'
        },
        {
          role: 'user',
          content: `Extract knowledge graph triples from: "${record.targetText}"`
        }
      ]);

      const triples = parseLLMResponse(response.content);
      extractedTriplesPerRecord.set(record.index, triples);

      if (triples.length > 0) {
        successCount++;
      } else {
        parseFailCount++;
        extractedTriplesPerRecord.set(record.index, []);
      }
    } catch (error: any) {
      failCount++;
      extractedTriplesPerRecord.set(record.index, []);

      if (error?.message?.includes('429') || error?.message?.includes('rate')) {
        console.log(`\n   ⚠ Rate limited at record ${i + 1}, waiting 10s...`);
        await sleep(10000);
      }
    }

    if (i < sample.length - 1) {
      await sleep(DELAY_MS);
    }
  }

  const totalTime = (Date.now() - startTime) / 1000;
  console.log(`\n   Done! ${successCount} ok, ${failCount} errors, ${parseFailCount} parse failures in ${totalTime.toFixed(1)}s\n`);

  // Evaluate
  console.log('[3/3] Evaluating against gold standard...');
  const evaluation = WebNLGEvaluator.evaluate(sample, extractedTriplesPerRecord);

  console.log('\n   BASELINE TRIPLE-LEVEL METRICS:');
  console.log(`     Precision: ${(evaluation.tripleMetrics.precision * 100).toFixed(2)}%`);
  console.log(`     Recall:    ${(evaluation.tripleMetrics.recall * 100).toFixed(2)}%`);
  console.log(`     F1-Score:  ${(evaluation.tripleMetrics.f1 * 100).toFixed(2)}%`);

  console.log('\n   BASELINE ENTITY-LEVEL METRICS:');
  console.log(`     Precision: ${(evaluation.entityMetrics.precision * 100).toFixed(2)}%`);
  console.log(`     Recall:    ${(evaluation.entityMetrics.recall * 100).toFixed(2)}%`);
  console.log(`     F1-Score:  ${(evaluation.entityMetrics.f1 * 100).toFixed(2)}%`);

  // Save results
  const results = {
    experiment: 'Baseline LLM - WebNLG (No Schema, No Validation)',
    model: 'llama-3.1-8b-instant (Groq) - Raw',
    sampleSize: SAMPLE_SIZE,
    seed: SEED,
    successfulExtractions: successCount,
    failedExtractions: failCount,
    parseFailures: parseFailCount,
    tripleMetrics: evaluation.tripleMetrics,
    entityMetrics: evaluation.entityMetrics,
    totalGoldTriples: evaluation.totalGoldTriples,
    totalExtractedTriples: evaluation.totalExtractedTriples,
    totalTimeSeconds: totalTime,
    timestamp: new Date().toISOString()
  };

  const resultsPath = join(process.cwd(), 'data', 'results', 'baseline-webnlg-results.json');
  writeFileSync(resultsPath, JSON.stringify(results, null, 2));
  console.log(`\n   Results saved: ${resultsPath}`);

  console.log('\n╔══════════════════════════════════════════════════════════╗');
  console.log('║    BASELINE EVALUATION COMPLETE                        ║');
  console.log('╚══════════════════════════════════════════════════════════╝');
}

main().catch(console.error);
