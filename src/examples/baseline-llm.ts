import 'dotenv/config';
import { join } from 'path';
import { GroqLLM } from '../llm/GroqLLM.js';
import { HotpotQAParser } from '../datasets/HotpotQAParser.js';

async function main() {
  try {
    console.log('BASELINE LLM EVALUATION - HOTPOTQA\n');
    console.log('='.repeat(60));
    
    const groqKey = process.env.GROQ_API_KEY!;
    const llm = new GroqLLM([groqKey], 'llama-3.1-8b-instant');

    const dataPath = join(process.cwd(), 'data', 'hotpotqa', 'hotpot_dev_distractor_v1.json');
    const questions = HotpotQAParser.parseFile(dataPath);
    
    const subset = questions.slice(0, 5);
    console.log(` Testing on ${subset.length} questions...\n`);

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
      
      const contextText = HotpotQAParser.getContextText(q);
      const truncatedContext = contextText.substring(0, 3000);
      
      const response = await llm.chat([
        {
          role: 'system',
          content: 'You are a helpful assistant. Answer questions based on the provided context. Be concise.'
        },
        {
          role: 'user',
          content: `Context:\n${truncatedContext}\n\nQuestion: ${q.question}\n\nAnswer:`
        }
      ]);
      
      const systemAnswer = response.content.trim();
      console.log(`\n Baseline Answer: ${systemAnswer}`);
      
      const goldAnswer = q.answer.toLowerCase().trim();
      const answerLower = systemAnswer.toLowerCase().trim();
      
      const exactMatch = answerLower === goldAnswer;
      const partialMatch = answerLower.includes(goldAnswer) || goldAnswer.includes(answerLower);
      
      if (exactMatch) {
        results.exactMatch++;
        results.correct++;
        console.log(' EXACT MATCH');
      } else if (partialMatch) {
        results.correct++;
        console.log(' PARTIAL MATCH');
      } else {
        console.log(' INCORRECT');
      }
      
      if (q.type === 'bridge') {
        results.bridgeQuestions.total++;
        if (exactMatch || partialMatch) results.bridgeQuestions.correct++;
      } else {
        results.comparisonQuestions.total++;
        if (exactMatch || partialMatch) results.comparisonQuestions.correct++;
      }
    }

    console.log('\n\n' + '='.repeat(60));
    console.log(' BASELINE LLM RESULTS\n');
    console.log('OVERALL:');
    console.log(`  Total Questions: ${results.total}`);
    console.log(`  Correct (Exact + Partial): ${results.correct}`);
    console.log(`  Accuracy: ${((results.correct / results.total) * 100).toFixed(2)}%\n`);
    
    console.log('BY QUESTION TYPE:');
    if (results.bridgeQuestions.total > 0) {
      console.log(`  Bridge Questions: ${results.bridgeQuestions.correct}/${results.bridgeQuestions.total} (${((results.bridgeQuestions.correct / results.bridgeQuestions.total) * 100).toFixed(2)}%)`);
    }
    if (results.comparisonQuestions.total > 0) {
      console.log(`  Comparison Questions: ${results.comparisonQuestions.correct}/${results.comparisonQuestions.total} (${((results.comparisonQuestions.correct / results.comparisonQuestions.total) * 100).toFixed(2)}%)`);
    }

  } catch (error) {
    console.error(' ERROR:', error);
  }
}

main();
