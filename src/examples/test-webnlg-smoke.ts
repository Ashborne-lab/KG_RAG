/**
 * Quick smoke test: loads schema, creates KG, populates 1 record, extracts triples
 * Run: npx tsx src/examples/test-webnlg-smoke.ts
 */
import 'dotenv/config';
import { join } from 'path';
import { writeFileSync } from 'fs';
import { KGPopulator } from '../agents/KGPopulator.js';
import { createKG, loadSchema } from '../wrappers/GenericKG.js';
import { WebNLGParser } from '../datasets/WebNLGParser.js';

async function main() {
  console.log('WEBNLG SMOKE TEST\n');

  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error('GROQ_API_KEY not found');

  // Load schema
  console.log('Loading webnlg schema...');
  const schema = loadSchema('webnlg');
  console.log('Schema loaded:', schema.domain, '- Entity types:', schema.entityTypes.length);

  // Load 1 record
  const dataPath = join(process.cwd(), 'data', 'WebNLG', 'webNLG2020_train.csv');
  const allRecords = WebNLGParser.parseFile(dataPath);
  const record = allRecords[6]!; // "Aarhus Airport is located in Tirstrup."
  console.log('Test record:', record.targetText);
  console.log('Gold triple:', JSON.stringify(record.triples[0]));

  // Create KG and populate
  console.log('\nPopulating KG...');
  const kg = createKG('webnlg');
  const populator = new KGPopulator(apiKey, kg, schema);
  const stats = await populator.populateFromText(record.targetText);
  console.log('Population stats:', JSON.stringify(stats));

  // Extract triples from KG
  const snapshot = kg.toJSON();
  console.log('Nodes:', snapshot.nodes.length);
  console.log('Edges:', snapshot.edges.length);

  for (const node of snapshot.nodes) {
    console.log('  Node:', node.label, '-', JSON.stringify(node.props));
  }
  for (const edge of snapshot.edges) {
    const src = snapshot.nodes.find(n => n.id === edge.from);
    const tgt = snapshot.nodes.find(n => n.id === edge.to);
    console.log('  Edge:', src?.props?.name, '-[', edge.label, ']->', tgt?.props?.name);
  }

  // Save snapshot
  const outPath = join(process.cwd(), 'data', 'results', 'webnlg-smoke-test.json');
  writeFileSync(outPath, JSON.stringify({ record, stats, snapshot }, null, 2));
  console.log('\nSnapshot saved to:', outPath);
  console.log('SMOKE TEST COMPLETE');
}

main().catch(console.error);
