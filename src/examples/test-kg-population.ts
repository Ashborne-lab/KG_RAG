import 'dotenv/config';
import { KGPopulator } from '../agents/KGPopulator.js';
import { createKG, loadSchema } from '../wrappers/GenericKG.js';

async function testKGPopulation() {
  console.log('Testing Automatic KG Population\n');

  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    console.error('GROQ_API_KEY not found!');
    return;
  }

  const schema = loadSchema('medical');
  const kg = createKG('medical');
  
  console.log('Initial KG State:');
  const initialSnapshot = kg.toJSON();
  console.log(`   Nodes: ${initialSnapshot.nodes.length}`);
  console.log(`   Edges: ${initialSnapshot.edges.length}`);
  console.log();

  const populator = new KGPopulator(apiKey, kg, schema);

  console.log('TEST 1: Single Document Population\n');

  const document1 = `
    The BRCA1 gene on chromosome 17 encodes a tumor suppressor protein.
    Mutations in BRCA1 increase risk of breast cancer and ovarian cancer.
    Patients with BRCA1 mutations may be treated with PARP inhibitors like
    Olaparib. Common side effects include fatigue, nausea, and anemia.
  `;

  try {
    console.log('Processing document...\n');
    const stats = await populator.populateFromText(document1);

    console.log('Population Complete!\n');
    console.log('Statistics:');
    console.log(`   Total entities extracted: ${stats.totalEntities}`);
    console.log(`   Successfully added: ${stats.addedEntities}`);
    console.log(`   Skipped: ${stats.skippedEntities}`);
    console.log(`   Processing time: ${stats.processingTime.toFixed(2)}s`);
    console.log();

    console.log('Entities by Type:');
    for (const [type, count] of Object.entries(stats.byType)) {
      console.log(`   ${type}: ${count}`);
    }
    console.log();

    console.log('Updated KG Stats:');
    const kgStats = populator.getKGStats();
    console.log(`   Total Nodes: ${kgStats.totalNodes}`);
    console.log(`   Total Edges: ${kgStats.totalEdges}`);
    console.log();

  } catch (error: any) {
    console.error('Error:', error.message);
    console.error(error.stack);
  }

  console.log('\nTEST 2: Batch Document Processing\n');

  const documents = [
    'TP53 gene mutations are found in many cancers. The TP53 protein regulates cell division.',
    'Aspirin is used to treat inflammation and pain. It inhibits COX enzymes.',
    'Diabetes mellitus causes high blood sugar. Treatment includes Metformin and insulin therapy.'
  ];

  try {
    console.log(`Processing ${documents.length} documents...\n`);
    const stats = await populator.populateFromDocuments(documents);

    console.log('Batch Population Complete!\n');
    console.log('Aggregate Statistics:');
    console.log(`   Total entities: ${stats.totalEntities}`);
    console.log(`   Added: ${stats.addedEntities}`);
    console.log(`   Skipped: ${stats.skippedEntities}`);
    console.log(`   Total time: ${stats.processingTime.toFixed(2)}s`);
    console.log(`   Avg per document: ${(stats.processingTime / documents.length).toFixed(2)}s`);
    console.log();

    console.log('Entities by Type:');
    for (const [type, count] of Object.entries(stats.byType)) {
      console.log(`   ${type}: ${count}`);
    }
    console.log();

  } catch (error: any) {
    console.error('Error:', error.message);
    console.error(error.stack);
  }

  console.log('\nFINAL KNOWLEDGE GRAPH STATE\n');
  
  const finalStats = populator.getKGStats();
  console.log('Summary:');
  console.log(`   Total Nodes: ${finalStats.totalNodes}`);
  console.log(`   Total Edges: ${finalStats.totalEdges}`);
  console.log();

  console.log('Sample Nodes:\n');
  
  const genes = populator.getNodesByLabel('Gene');
  if (genes.length > 0) {
    console.log('Genes:');
    genes.slice(0, 3).forEach(gene => {
      console.log(`  - ${gene.props.name}`);
    });
    console.log();
  }

  const diseases = populator.getNodesByLabel('Disease');
  if (diseases.length > 0) {
    console.log('Diseases:');
    diseases.slice(0, 5).forEach(disease => {
      console.log(`  - ${disease.props.name}`);
    });
    console.log();
  }

  console.log('Automatic KG population test complete!\n');
  console.log('TEXT to KNOWLEDGE GRAPH automatically!\n');
}

testKGPopulation();
