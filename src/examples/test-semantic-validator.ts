import 'dotenv/config';
import { SemanticValidator } from '../agents/SemanticValidator.js';
import { createKG, loadSchema } from '../wrappers/GenericKG.js';

async function testSemanticValidator() {
  console.log('\n🧪 TESTING SEMANTIC VALIDATOR\n');
  console.log('════════════════════════════════════════════════════════════\n');

  const apiKey = process.env.GROQ_API_KEY!;
  if (!apiKey) {
    console.error('❌ GROQ_API_KEY not found in .env file!');
    process.exit(1);
  }

  const validator = new SemanticValidator(apiKey);
  
  // Use GenericKG with medical schema
  const schema = loadSchema('medical');
  const kg = createKG('medical');

  // Build test graph with INTENTIONAL CONTRADICTION
  console.log('📊 Building test graph with contradiction...\n');
  
  const brca1 = kg.addEntity('Gene', { 
    name: 'BRCA1', 
    chromosome: '17', 
    function: 'DNA repair' 
  });
  
  const breastCancer = kg.addEntity('Disease', { 
    name: 'Breast Cancer', 
    type: 'cancer', 
    symptoms: 'Lump in breast, Skin changes', 
    prevalence: 'high' 
  });
  
  const olaparib = kg.addEntity('Chemical', { 
    name: 'Olaparib', 
    type: 'PARP inhibitor', 
    dosage: '300mg', 
    sideEffects: 'Nausea, Fatigue', 
    fdaApproved: true 
  });

  // Add normal relationship
  kg.addRelationship('treats', olaparib, breastCancer, { confidence: 0.9 });
  
  // ADD CONTRADICTION! (same drug causes the disease it treats)
  kg.addRelationship('induces', olaparib, breastCancer, { confidence: 0.8 });

  // Add gene-disease relationship
  kg.addRelationship('associated_with', brca1, breastCancer, { confidence: 0.95 });

  const snapshot = kg.toJSON();
  
  console.log(`✅ Graph built:`);
  console.log(`   Nodes: ${snapshot.nodes.length}`);
  console.log(`   Edges: ${snapshot.edges.length}`);
  console.log(`   Contradiction: Olaparib TREATS and INDUCES Breast Cancer\n`);

  console.log('════════════════════════════════════════════════════════════\n');

  // TEST 1: L1 Structural Validation
  console.log('🔍 TEST 1: L1 (STRUCTURAL) VALIDATION\n');
  const l1Result = SemanticValidator.validateStructure(snapshot);
  console.log(`   Result: ${l1Result.valid ? '✅ VALID' : '❌ INVALID'}`);
  console.log(`   Errors: ${l1Result.errors.length}`);
  console.log(`   Warnings: ${l1Result.warnings.length}`);
  
  if (l1Result.errors.length > 0) {
    console.log('\n   🚨 Errors:');
    l1Result.errors.forEach((err: string) => console.log(`      - ${err}`));
  }
  if (l1Result.warnings.length > 0) {
    console.log('\n   ⚠️  Warnings:');
    l1Result.warnings.forEach((warn: string) => console.log(`      - ${warn}`));
  }
  console.log('\n════════════════════════════════════════════════════════════\n');

  // TEST 2: L2 Domain Rules (PASS STRING, NOT SCHEMA!)
  console.log('🔍 TEST 2: L2 (DOMAIN RULES) VALIDATION\n');
  const l2Result = SemanticValidator.ValiateDomainRules(snapshot, schema as any);

  console.log(`   Result: ${l2Result.valid ? '✅ VALID' : '❌ INVALID'}`);
  console.log(`   Errors: ${l2Result.errors.length}`);
  console.log(`   Warnings: ${l2Result.warnings.length}`);
  
  if (l2Result.errors.length > 0) {
    console.log('\n   🚨 Errors:');
    l2Result.errors.forEach((err: string) => console.log(`      - ${err}`));
  }
  if (l2Result.warnings.length > 0) {
    console.log('\n   ⚠️  Warnings (first 3):');
    l2Result.warnings.slice(0, 3).forEach((warn: string) => console.log(`      - ${warn}`));
  }
  console.log('\n════════════════════════════════════════════════════════════\n');

  // TEST 3: L3 LLM Semantic Validation (PASS STRING!)
  console.log('🔍 TEST 3: L3 (LLM SEMANTIC) VALIDATION\n');
  console.log('   🤖 Asking LLM to find contradictions...\n');
  
  const l3Result = await validator.validateSemantics(snapshot, 'medical');
  console.log(`   Result: ${l3Result.valid ? '✅ VALID' : '❌ INVALID'}`);
  console.log(`   Errors: ${l3Result.errors.length}`);
  console.log(`   Warnings: ${l3Result.warnings.length}`);
  
  if (l3Result.errors.length > 0) {
    console.log('\n   🚨 LLM CAUGHT THESE CONTRADICTIONS:');
    l3Result.errors.forEach((err: string) => console.log(`      - ${err}`));
  }
  if (l3Result.warnings.length > 0) {
    console.log('\n   ⚠️  LLM Warnings:');
    l3Result.warnings.forEach((warn: string) => console.log(`      - ${warn}`));
  }
  console.log('\n════════════════════════════════════════════════════════════\n');

  // TEST 4: Comprehensive Validation (PASS STRING!)
  console.log('🔍 TEST 4: COMPREHENSIVE VALIDATION (L1+L2+L3)\n');
  console.log('   Running all validation levels...\n');
  
  const fullResult = await validator.validateAll(snapshot, 'medical');
  
  console.log('📋 FINAL RESULTS:');
  console.log(`   Overall Valid: ${fullResult.valid ? '✅ YES' : '❌ NO'}`);
  console.log(`   Processing Time: ${fullResult.processingTime.toFixed(3)}s\n`);
  
  console.log('   BREAKDOWN:');
  console.log(`      L1 (Structural):  ${fullResult.breakdown.structural.valid ? '✅ Pass' : '❌ Fail'}`);
  console.log(`      L2 (Domain Rules): ${fullResult.breakdown.domainRules.valid ? '✅ Pass' : '❌ Fail'}`);
  console.log(`      L3 (LLM Semantic): ${fullResult.breakdown.semanticLLM.valid ? '✅ Pass' : '❌ Fail'}\n`);
  
  if (fullResult.errors.length > 0) {
    console.log(`   🚨 TOTAL ERRORS: ${fullResult.errors.length}`);
    fullResult.errors.forEach((err: string) => console.log(`      - ${err}`));
  }
  
  if (fullResult.warnings.length > 0) {
    console.log(`\n   ⚠️  TOTAL WARNINGS: ${fullResult.warnings.length} (showing first 5)`);
    fullResult.warnings.slice(0, 5).forEach((warn: string) => console.log(`      - ${warn}`));
  }
  
  console.log('\n════════════════════════════════════════════════════════════');
  console.log('✅ SEMANTIC VALIDATOR TEST COMPLETE!\n');
}

testSemanticValidator().catch(console.error);
