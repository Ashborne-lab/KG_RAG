/**
 * Quick test script for WebNLGParser - verifies parsing, dedup, and sampling
 * Run: npx tsx src/examples/test-webnlg-parser.ts
 */
import { join } from 'path';
import { writeFileSync } from 'fs';
import { WebNLGParser } from '../datasets/WebNLGParser.js';

const dataPath = join(process.cwd(), 'data', 'WebNLG', 'webNLG2020_train.csv');

console.log('Loading WebNLG CSV...');
const records = WebNLGParser.parseFile(dataPath);

const output: Record<string, any> = {
  totalRecords: records.length,
  first3: records.slice(0, 3).map(r => ({
    index: r.index,
    input: r.inputText.substring(0, 80),
    target: r.targetText.substring(0, 80),
    tripleCount: r.triples.length,
    triples: r.triples
  })),
  sampleSize: 0,
  sample: [] as any[],
  normTests: {
    cityServed: WebNLGParser.normalizePredicate('cityServed'),
    elevationAboveTheSeaLevel: WebNLGParser.normalizePredicate('elevationAboveTheSeaLevel'),
    isPartOf: WebNLGParser.normalizePredicate('isPartOf'),
    '1stRunwayLengthFeet': WebNLGParser.normalizePredicate('1stRunwayLengthFeet')
  }
};

const sample = WebNLGParser.getRandomSample(records, 5, 42);
output.sampleSize = sample.length;
output.sample = sample.map(s => ({
  subject: s.triples[0]?.subject,
  predicate: s.triples[0]?.predicate,
  object: s.triples[0]?.object,
  targetText: s.targetText.substring(0, 80)
}));

// Write results to file for easy inspection
const outPath = join(process.cwd(), 'data', 'results', 'parser-test-output.json');
writeFileSync(outPath, JSON.stringify(output, null, 2));
console.log('Results written to: ' + outPath);
console.log('Total records: ' + records.length);
