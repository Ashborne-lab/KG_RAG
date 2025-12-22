import 'dotenv/config';
import { join } from 'path';
import { createKG } from '../wrappers/GenericKG.js';
import { QueryAgent } from '../agents/QueryAgent.js';
import { HotpotQAParser } from '../datasets/HotpotQAParser.js';

async function main() {
  console.log('🧠 HOTPOTQA WITH QUERYAGENT + REAL EMBEDDINGS\n');
  console.log('='.repeat(60));
  
  const groqKey = process.env.GROQ_API_KEY!;
  
  // Load HotpotQA questions
  const dataPath = join(process.cwd(), 'data', 'hotpotqa', 'hotpot_dev_distractor_v1.json');
  const questions = HotpotQAParser.parseFile(dataPath);
  
  const subset = questions.slice(0, 20);
  console.log(`Testing on ${subset.length} questions...\n`);
  
  const results = {
    total: subset.length,
    correct: 0,
    bridgeQuestions: { total: 0, correct: 0 },
    comparisonQuestions: { total: 0, correct: 0 }
  };
  
  for (let i = 0; i < subset.length; i++) {
    const q = subset[i]!;
    
    console.log(`\n${'='.repeat(60)}`);
    console.log(`[${i + 1}/${subset.length}] ${q.type.toUpperCase()}`);
    console.log(`Q: ${q.question}`);
    console.log(`Gold: ${q.answer}`);
    
    // Create fresh KG for this question (with context)
    const kg = createKG('generic'); // You can use any schema
    
    // Add context as entities
    const contextText = HotpotQAParser.getContextText(q);
    const sentences = contextText.split(/(?<=[.!?])\s+/);
    
    for (let j = 0; j < Math.min(sentences.length, 30); j++) {
      kg.addEntity('Document', { 
        name: `Fact_${j}`,
        content: sentences[j]
      });
    }
    
    // Create QueryAgent with real embeddings
    const schema = kg.getSchema();
    const agent = new QueryAgent(groqKey, kg, schema);
    
    // Query using the agent
    const result = await agent.query(q.question);
    
    console.log(`Answer: ${result.answer}`);
    console.log(`Method: ${result.retrievalMethod}`);
    console.log(`Confidence: ${result.confidence.toFixed(2)}`);
    
    // Simple matching
    const answerLower = result.answer.toLowerCase();
    const goldLower = q.answer.toLowerCase();
    
    const isCorrect = answerLower.includes(goldLower) || goldLower.includes(answerLower);
    
    if (isCorrect) {
      results.correct++;
      console.log('✓ CORRECT');
    } else {
      console.log('✗ INCORRECT');
    }
    
    if (q.type === 'bridge') {
      results.bridgeQuestions.total++;
      if (isCorrect) results.bridgeQuestions.correct++;
    } else {
      results.comparisonQuestions.total++;
      if (isCorrect) results.comparisonQuestions.correct++;
    }
  }
  
  console.log('\n\n' + '='.repeat(60));
  console.log('RESULTS\n');
  console.log(`Total: ${results.total}`);
  console.log(`Correct: ${results.correct}`);
  console.log(`Accuracy: ${((results.correct / results.total) * 100).toFixed(1)}%\n`);
  
  if (results.bridgeQuestions.total > 0) {
    console.log(`Bridge: ${results.bridgeQuestions.correct}/${results.bridgeQuestions.total} (${((results.bridgeQuestions.correct / results.bridgeQuestions.total) * 100).toFixed(1)}%)`);
  }
  if (results.comparisonQuestions.total > 0) {
    console.log(`Comparison: ${results.comparisonQuestions.correct}/${results.comparisonQuestions.total} (${((results.comparisonQuestions.correct / results.comparisonQuestions.total) * 100).toFixed(1)}%)`);
  }
}

main();
