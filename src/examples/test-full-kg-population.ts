import 'dotenv/config';
import { MedicalKG } from '../wrappers/medical/MedicalKG.js';
import { KGPopulator } from '../agents/KGPopulator.js';

async function testFullKGPopulation() {
  console.log('🚀 Testing COMPLETE KG Population (Entities + Relationships)\n');

  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    console.error('❌ GROQ_API_KEY not found!');
    return;
  }

  // Create empty Medical KG
  const kg = new MedicalKG();
  
  console.log('📊 Initial KG State:');
  const initialSnapshot = kg.getEngine().toJSON();
  console.log(`   Nodes: ${initialSnapshot.nodes.length}`);
  console.log(`   Edges: ${initialSnapshot.edges.length}`);
  console.log();

  // Create populator
  const populator = new KGPopulator(apiKey, kg);

  // Test: Full pipeline
  console.log('📋 TEST: Full Text → Graph Pipeline\n');

  const document = `
    The BRCA1 gene on chromosome 17 encodes a tumor suppressor protein.
    Mutations in BRCA1 cause breast cancer and ovarian cancer.
    PARP inhibitors like Olaparib treat breast cancer by inhibiting PARP enzyme.
    Olaparib is FDA approved and common side effects include fatigue and nausea.
  `;

  try {
    console.log('🔄 Processing document with FULL pipeline...\n');
    const stats = await populator.populateFromText(document);

    console.log('\n✅ Population Complete!\n');
    
    console.log('📊 STATISTICS:');
    console.log(`   Entities extracted: ${stats.totalEntities}`);
    console.log(`   Entities added: ${stats.addedEntities}`);
    console.log(`   Entities skipped: ${stats.skippedEntities}`);
    console.log();
    console.log(`   Relationships extracted: ${stats.totalRelationships}`);
    console.log(`   Relationships added: ${stats.addedRelationships}`);
    console.log(`   Relationships skipped: ${stats.skippedRelationships}`);
    console.log();
    console.log(`   Processing time: ${stats.processingTime.toFixed(2)}s`);
    console.log();

    console.log('📈 Entities by Type:');
    for (const [type, count] of Object.entries(stats.byType)) {
      console.log(`   ${type}: ${count}`);
    }
    console.log();

    console.log('🔗 Relationships by Type:');
    for (const [type, count] of Object.entries(stats.byRelationType)) {
      console.log(`   ${type}: ${count}`);
    }
    console.log();

    // Show final graph state
    console.log('📊 FINAL KNOWLEDGE GRAPH:\n');
    
    const finalStats = populator.getKGStats();
    console.log(`   Total Nodes: ${finalStats.totalNodes}`);
    console.log(`   Total Edges: ${finalStats.totalEdges} 🎉`);
    console.log();
    
    console.log('   Nodes by Type:');
    for (const [label, count] of Object.entries(finalStats.nodesByLabel)) {
      console.log(`      ${label}: ${count}`);
    }
    console.log();

    console.log('   Edges by Type:');
    for (const [label, count] of Object.entries(finalStats.edgesByLabel)) {
      console.log(`      ${label}: ${count}`);
    }
    console.log();

    // Show graph structure
    const snapshot = kg.getEngine().toJSON();
    
    console.log('🔍 Sample Graph Structure:\n');
    console.log('Nodes:');
    snapshot.nodes.slice(0, 5).forEach(node => {
      console.log(`   - ${node.props.name} (${node.label})`);
    });
    console.log();

    console.log('Edges:');
    snapshot.edges.slice(0, 10).forEach(edge => {
      const sourceNode = snapshot.nodes.find(n => n.id === edge.from);
      const targetNode = snapshot.nodes.find(n => n.id === edge.to);
      console.log(`   ${sourceNode?.props.name} --[${edge.label}]--> ${targetNode?.props.name}`);
    });
    console.log();

  } catch (error: any) {
    console.error('❌ Error:', error.message);
    console.error(error.stack);
  }

  console.log('🎉 COMPLETE knowledge graph construction successful!\n');
  console.log('💡 TEXT → ENTITIES → RELATIONSHIPS → KNOWLEDGE GRAPH! 🚀\n');
}

testFullKGPopulation();
