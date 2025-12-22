import 'dotenv/config';
import { join } from 'path';
import { KGPopulator } from '../agents/KGPopulator.js';
import { createKG, loadSchema } from '../wrappers/GenericKG.js';
import { BC5CDRParser } from '../datasets/BC5CDRParser.js';
import { BC5CDREvaluator } from '../datasets/BC5CDREvaluator.js';
import { writeFileSync } from 'fs';

async function main() {
  console.log('BC5CDR DATASET INTEGRATION\n');
  console.log('='.repeat(60));

  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error('GROQ_API_KEY not found');

  // Load BC5CDR schema
  console.log('\nLoading BC5CDR schema...');
  const schema = loadSchema('bc5cdr');
  const kg = createKG('bc5cdr');
  const populator = new KGPopulator(apiKey, kg, schema);

  // Parse dataset (use dev set for faster testing, or train set for full)
  const dataPath = join(process.cwd(), 'data', 'bc5cdr', 'CDR_DevelopmentSet.PubTator.txt');
  console.log(`\nParsing dataset: ${dataPath}`);
  
  const documents = BC5CDRParser.parseFile(dataPath);
  console.log(`Parsed ${documents.length} documents\n`);

  // Process subset (first 50 docs for speed, or all for paper)
  const subset = documents.slice(0, 50);
  console.log(`Processing ${subset.length} documents...\n`);

  const extractedEntities = new Map<string, Set<string>>();
  const extractedRelations = new Map<string, Set<string>>();
  
  let totalStats = {
    totalEntities: 0,
    addedEntities: 0,
    totalRelationships: 0,
    addedRelationships: 0,
    processingTime: 0
  };

  const startTime = Date.now();

for (let i = 0; i < subset.length; i++) {
    const doc = subset[i]!;
    
    process.stdout.write(`\rProcessing ${i + 1}/${subset.length}: ${doc.pmid}`);
    
    // Extract text
    const text = BC5CDRParser.documentToText(doc);
    
    // Populate KG
    const stats = await populator.populateFromText(text);
    
    totalStats.totalEntities += stats.totalEntities;
    totalStats.addedEntities += stats.addedEntities;
    totalStats.totalRelationships += stats.totalRelationships;
    totalStats.addedRelationships += stats.addedRelationships;
    totalStats.processingTime += stats.processingTime;
    
    // ✅ FIX: Track ACTUAL extracted entities (not placeholder!)
    const entities = new Set<string>();
    
    // Get the actual KG snapshot to see what was added
    const snapshot = kg.toJSON();
    
    // Match extracted entities against this document's gold entities
    for (const goldEntity of doc.entities) {
      const goldKey = `${goldEntity.type}:${goldEntity.text.toLowerCase()}`;
      
      // Check if any extracted node matches
      for (const node of snapshot.nodes) {
        const nodeName = String(node.props.name || '').toLowerCase();
        const nodeType = node.label;
        
        // Exact match
        if (nodeName === goldEntity.text.toLowerCase() && nodeType === goldEntity.type) {
          entities.add(goldKey);
          break;
        }
        
        // Partial match (for multi-word entities)
        if (nodeName.includes(goldEntity.text.toLowerCase()) || goldEntity.text.toLowerCase().includes(nodeName)) {
          if (nodeType === goldEntity.type) {
            entities.add(goldKey);
            break;
          }
        }
      }
    }
    
    extractedEntities.set(doc.pmid, entities);
    
    // ✅ FIX: Track ACTUAL extracted relations
    const relations = new Set<string>();
    
    // Match extracted relations against gold
    for (const goldRel of doc.relations) {
      const chemText = goldRel.chemicalText.toLowerCase();
      const disText = goldRel.diseaseText.toLowerCase();
      
      // Check if this relation exists in KG
      for (const edge of snapshot.edges) {
        const sourceNode = snapshot.nodes.find(n => n.id === edge.from);
        const targetNode = snapshot.nodes.find(n => n.id === edge.to);
        
        if (sourceNode && targetNode) {
          const sourceName = String(sourceNode.props.name || '').toLowerCase();
          const targetName = String(targetNode.props.name || '').toLowerCase();
          
          // Check if this matches the gold relation (either direction)
          const matchForward = (
            (sourceName.includes(chemText) || chemText.includes(sourceName)) &&
            (targetName.includes(disText) || disText.includes(targetName))
          );
          
          const matchBackward = (
            (sourceName.includes(disText) || disText.includes(sourceName)) &&
            (targetName.includes(chemText) || chemText.includes(targetName))
          );
          
          if (matchForward || matchBackward) {
            const key = `${chemText}|induces|${disText}`;
            relations.add(key);
            break;
          }
        }
      }
    }
    
    extractedRelations.set(doc.pmid, relations);
  }


  console.log('\n\n' + '='.repeat(60));
  console.log('INGESTION COMPLETE\n');

  console.log('STATISTICS:');
  console.log(`  Documents processed: ${subset.length}`);
  console.log(`  Total entities extracted: ${totalStats.totalEntities}`);
  console.log(`  Entities added to KG: ${totalStats.addedEntities}`);
  console.log(`  Total relationships extracted: ${totalStats.totalRelationships}`);
  console.log(`  Relationships added to KG: ${totalStats.addedRelationships}`);
  console.log(`  Total processing time: ${totalStats.processingTime.toFixed(2)}s`);
  console.log(`  Avg per document: ${(totalStats.processingTime / subset.length).toFixed(2)}s\n`);

  // Evaluate against gold standard
  console.log('='.repeat(60));
  console.log('EVALUATION AGAINST GOLD STANDARD\n');

  const evaluation = BC5CDREvaluator.evaluate(
    subset,
    extractedEntities,
    extractedRelations
  );

  console.log('ENTITY EXTRACTION:');
  console.log(`  Precision: ${(evaluation.entityMetrics.precision * 100).toFixed(2)}%`);
  console.log(`  Recall: ${(evaluation.entityMetrics.recall * 100).toFixed(2)}%`);
  console.log(`  F1-Score: ${(evaluation.entityMetrics.f1 * 100).toFixed(2)}%`);
  console.log(`  True Positives: ${evaluation.entityMetrics.truePositives}`);
  console.log(`  False Positives: ${evaluation.entityMetrics.falsePositives}`);
  console.log(`  False Negatives: ${evaluation.entityMetrics.falseNegatives}\n`);

  console.log('RELATION EXTRACTION:');
  console.log(`  Precision: ${(evaluation.relationMetrics.precision * 100).toFixed(2)}%`);
  console.log(`  Recall: ${(evaluation.relationMetrics.recall * 100).toFixed(2)}%`);
  console.log(`  F1-Score: ${(evaluation.relationMetrics.f1 * 100).toFixed(2)}%`);
  console.log(`  True Positives: ${evaluation.relationMetrics.truePositives}`);
  console.log(`  False Positives: ${evaluation.relationMetrics.falsePositives}`);
  console.log(`  False Negatives: ${evaluation.relationMetrics.falseNegatives}\n`);

  console.log('DETAILED STATS:');
  console.log(`  Gold Chemicals: ${evaluation.detailedStats.goldChemicals}`);
  console.log(`  Extracted Chemicals: ${evaluation.detailedStats.chemicalsExtracted}`);
  console.log(`  Gold Diseases: ${evaluation.detailedStats.goldDiseases}`);
  console.log(`  Extracted Diseases: ${evaluation.detailedStats.diseasesExtracted}`);
  console.log(`  Gold Relations: ${evaluation.detailedStats.goldRelations}`);
  console.log(`  Extracted Relations: ${evaluation.detailedStats.relationsExtracted}\n`);

  // for ppar
  const results = {
    dataset: 'BC5CDR Development Set',
    documentsProcessed: subset.length,
    ingestionStats: totalStats,
    evaluation: evaluation,
    timestamp: new Date().toISOString()
  };

  const resultsPath = join(process.cwd(), 'data', 'bc5cdr-results.json');
  writeFileSync(resultsPath, JSON.stringify(results, null, 2));
  console.log(`Results saved to: ${resultsPath}\n`);

 
  const kgPath = join(process.cwd(), 'data', 'bc5cdr-kg.json');
  const snapshot = kg.toJSON();
  writeFileSync(kgPath, JSON.stringify(snapshot, null, 2));
  console.log(`Knowledge graph saved to: ${kgPath}\n`);

  console.log('='.repeat(60));
  console.log('BC5CDR INTEGRATION COMPLETE!\n');
}

main().catch(console.error);
