/**
 * Baseline LLM Comparison for BC5CDR
 * Raw LLM extraction vs GenericKG pipeline on biomedical text.
 * 
 * Usage: npx tsx src/experiments/baseline-bc5cdr.ts
 */
import 'dotenv/config';
import { join } from 'path';
import { writeFileSync } from 'fs';
import { GroqLLM } from '../llm/GroqLLM.js';
import { BC5CDRParser } from '../datasets/BC5CDRParser.js';
import { BC5CDREvaluator } from '../datasets/BC5CDREvaluator.js';

const NUM_DOCS = 50;
const DELAY_MS = 2000;

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function main() {
  console.log('╔══════════════════════════════════════════════════════════╗');
  console.log('║    BASELINE LLM COMPARISON - BC5CDR                     ║');
  console.log('╚══════════════════════════════════════════════════════════╝\n');

  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error('GROQ_API_KEY not found');

  const llm = new GroqLLM([apiKey], 'llama-3.1-8b-instant');

  // Load BC5CDR data
  console.log('[1/3] Loading BC5CDR dataset...');
  const dataPath = join(process.cwd(), 'data', 'bc5cdr', 'CDR_DevelopmentSet.PubTator.txt');
  const documents = BC5CDRParser.parseFile(dataPath);
  const subset = documents.slice(0, NUM_DOCS);
  console.log(`   Loaded ${documents.length} docs, using ${subset.length}\n`);

  // Extract with raw LLM
  console.log('[2/3] Running raw LLM extraction...');
  const extractedEntities = new Map<string, Set<string>>();
  const extractedRelations = new Map<string, Set<string>>();
  let successCount = 0;
  let failCount = 0;
  const startTime = Date.now();

  for (let i = 0; i < subset.length; i++) {
    const doc = subset[i]!;
    const text = BC5CDRParser.documentToText(doc);
    process.stdout.write(`\r   Processing ${i + 1}/${subset.length}`);

    try {
      const response = await llm.chat([
        {
          role: 'system',
          content: `You are a biomedical NER and relation extraction assistant. From the given text:
1. Extract all Chemical and Disease entities
2. Identify Chemical-Disease relations (specifically "induces" or "CID" relations)
Return ONLY JSON: { "entities": [{"name": "...", "type": "Chemical"|"Disease"}], "relations": [{"chemical": "...", "disease": "...", "type": "CID"}] }`
        },
        {
          role: 'user',
          content: text
        }
      ]);

      // Parse response
      const entities = new Set<string>();
      const relations = new Set<string>();

      try {
        let jsonStr = response.content;
        const jsonMatch = jsonStr.match(/```(?:json)?\s*([\s\S]*?)```/);
        if (jsonMatch) jsonStr = jsonMatch[1]!;
        const objMatch = jsonStr.match(/\{[\s\S]*\}/);
        if (objMatch) jsonStr = objMatch[0];

        const parsed = JSON.parse(jsonStr);

        if (Array.isArray(parsed.entities)) {
          for (const ent of parsed.entities) {
            if (ent.name && ent.type) {
              entities.add(`${ent.type}:${ent.name.toLowerCase()}`);
            }
          }
        }

        if (Array.isArray(parsed.relations)) {
          for (const rel of parsed.relations) {
            if (rel.chemical && rel.disease) {
              relations.add(`${rel.chemical.toLowerCase()}|induces|${rel.disease.toLowerCase()}`);
            }
          }
        }

        successCount++;
      } catch {
        failCount++;
      }

      extractedEntities.set(doc.pmid, entities);
      extractedRelations.set(doc.pmid, relations);

    } catch (error: any) {
      failCount++;
      extractedEntities.set(doc.pmid, new Set());
      extractedRelations.set(doc.pmid, new Set());

      if (error?.message?.includes('429') || error?.message?.includes('rate')) {
        console.log(`\n   ⚠ Rate limited, waiting 10s...`);
        await sleep(10000);
      }
    }

    if (i < subset.length - 1) {
      await sleep(DELAY_MS);
    }
  }

  const totalTime = (Date.now() - startTime) / 1000;
  console.log(`\n   Done! ${successCount} ok, ${failCount} failed in ${totalTime.toFixed(1)}s\n`);

  // Evaluate
  console.log('[3/3] Evaluating against gold standard...');
  const evaluation = BC5CDREvaluator.evaluate(subset, extractedEntities, extractedRelations);

  console.log('\n   BASELINE ENTITY METRICS:');
  console.log(`     Precision: ${(evaluation.entityMetrics.precision * 100).toFixed(2)}%`);
  console.log(`     Recall:    ${(evaluation.entityMetrics.recall * 100).toFixed(2)}%`);
  console.log(`     F1-Score:  ${(evaluation.entityMetrics.f1 * 100).toFixed(2)}%`);

  console.log('\n   BASELINE RELATION METRICS:');
  console.log(`     Precision: ${(evaluation.relationMetrics.precision * 100).toFixed(2)}%`);
  console.log(`     Recall:    ${(evaluation.relationMetrics.recall * 100).toFixed(2)}%`);
  console.log(`     F1-Score:  ${(evaluation.relationMetrics.f1 * 100).toFixed(2)}%`);

  // Save results
  const results = {
    experiment: 'Baseline LLM - BC5CDR (No Schema, No Validation)',
    model: 'llama-3.1-8b-instant (Groq) - Raw',
    documentsProcessed: subset.length,
    successfulExtractions: successCount,
    failedExtractions: failCount,
    entityMetrics: evaluation.entityMetrics,
    relationMetrics: evaluation.relationMetrics,
    detailedStats: evaluation.detailedStats,
    totalTimeSeconds: totalTime,
    timestamp: new Date().toISOString()
  };

  const resultsPath = join(process.cwd(), 'data', 'results', 'baseline-bc5cdr-results.json');
  writeFileSync(resultsPath, JSON.stringify(results, null, 2));
  console.log(`\n   Results saved: ${resultsPath}`);

  console.log('\n╔══════════════════════════════════════════════════════════╗');
  console.log('║    BASELINE BC5CDR COMPLETE                             ║');
  console.log('╚══════════════════════════════════════════════════════════╝');
}

main().catch(console.error);
