import 'dotenv/config';
import { join } from 'path';
import { KGPopulator } from '../agents/KGPopulator.js';
import { QueryAgent } from '../agents/QueryAgent.js';
import { createKG, loadSchema } from '../wrappers/GenericKG.js';
import { HotpotQAParser } from '../datasets/HotpotQAParser.js';

async function main() {
  try {
    console.log('MULTI-HOP QA EVALUATION - HOTPOTQA\n');
    console.log('='.repeat(60));
   const groqKey = process.env.GROQ_API_KEY!;
    if (!groqKey) {
      throw new Error('GROQ_API_KEY not found in environment');
    }
    console.log('✅ Groq API Key loaded:', groqKey.substring(0, 10) + '...');

    // Load HotpotQA schema
    console.log('\n📋 Loading HotpotQA schema...');
    const schema = loadSchema('hotpotqa');
    console.log('✅ Schema loaded:', schema.domain);

    const kg = createKG('hotpotqa');
    const populator = new KGPopulator(groqKey, kg, schema);
    const queryAgent = new QueryAgent(groqKey, kg, schema);
    console.log('✅ KG and agents initialized');

    // Parse HotpotQA dataset
    const dataPath = join(process.cwd(), 'data', 'hotpotqa', 'hotpot_dev_distractor_v1.json');
    console.log(`\n📂 Looking for dataset at: ${dataPath}`);
    
    console.log('📖 Parsing dataset (this may take a moment)...');
    const questions = HotpotQAParser.parseFile(dataPath);
    console.log(`✅ Parsed ${questions.length} questions\n`);

    // Test on subset (20 questions for speed)
    const subset = questions.slice(0, 5);
    console.log(`🎯 Testing on ${subset.length} questions...\n`);

    const results = {
      total: subset.length,
      correct: 0,
      exactMatch: 0,
      bridgeQuestions: { total: 0, correct: 0 },
      comparisonQuestions: { total: 0, correct: 0 }
    };

    for (let i = 0; i < subset.length; i++) {
      const q = subset[i]!;
      
      console.log(`\n${'='.repeat(60)}`);
      console.log(`[${i + 1}/${subset.length}] ${q.type.toUpperCase()} QUESTION`);
      console.log(`Question: ${q.question}`);
      console.log(`Gold Answer: ${q.answer}`);
      
      // Populate KG with context
      console.log('\n⏳ Populating KG with context...');
      const contextText = HotpotQAParser.getContextText(q);
      await populator.populateFromText(contextText);
      
      // Query
      console.log('🤔 Querying system...');
      const result = await queryAgent.query(q.question);
      console.log(`\n💡 System Answer: ${result.answer}`);
      console.log(`📊 Confidence: ${(result.confidence * 100).toFixed(1)}%`);
      
      // Evaluate
      const goldAnswer = q.answer.toLowerCase().trim();
      const systemAnswer = result.answer.toLowerCase().trim();
      
      const exactMatch = systemAnswer === goldAnswer;
      const partialMatch = systemAnswer.includes(goldAnswer) || goldAnswer.includes(systemAnswer);
      
      if (exactMatch) {
        results.exactMatch++;
        results.correct++;
        console.log('✅ EXACT MATCH');
      } else if (partialMatch) {
        results.correct++;
        console.log('✅ PARTIAL MATCH');
      } else {
        console.log('❌ INCORRECT');
      }
      
      // Track by type
      if (q.type === 'bridge') {
        results.bridgeQuestions.total++;
        if (exactMatch || partialMatch) results.bridgeQuestions.correct++;
      } else {
        results.comparisonQuestions.total++;
        if (exactMatch || partialMatch) results.comparisonQuestions.correct++;
      }
      
      // Clear KG for next question
      kg.clear();
    }

    // Final results
    console.log('\n\n' + '='.repeat(60));
    console.log('📊 MULTI-HOP QA RESULTS\n');
    
    console.log('OVERALL:');
    console.log(`  Total Questions: ${results.total}`);
    console.log(`  Correct (Exact + Partial): ${results.correct}`);
    console.log(`  Exact Match: ${results.exactMatch}`);
    console.log(`  Accuracy: ${((results.correct / results.total) * 100).toFixed(2)}%`);
    console.log(`  Exact Match Rate: ${((results.exactMatch / results.total) * 100).toFixed(2)}%\n`);
    
    console.log('BY QUESTION TYPE:');
    if (results.bridgeQuestions.total > 0) {
      console.log(`  Bridge Questions: ${results.bridgeQuestions.correct}/${results.bridgeQuestions.total} (${((results.bridgeQuestions.correct / results.bridgeQuestions.total) * 100).toFixed(2)}%)`);
    }
    if (results.comparisonQuestions.total > 0) {
      console.log(`  Comparison Questions: ${results.comparisonQuestions.correct}/${results.comparisonQuestions.total} (${((results.comparisonQuestions.correct / results.comparisonQuestions.total) * 100).toFixed(2)}%)`);
    }
    
    console.log('\n' + '='.repeat(60));
    console.log('✅ MULTI-HOP QA TEST COMPLETE!\n');
    
     console.log('\n💾 CACHE STATISTICS:');
    console.log(JSON.stringify(populator.getCacheStats(), null, 2));

  } catch (error) {
    console.error('\n❌ ERROR:', error);
    if (error instanceof Error) {
      console.error('Stack trace:', error.stack);
    }
    process.exit(1);
  }

}

main().catch(error => {
  console.error('❌ Unhandled error:', error);
  process.exit(1);
});

