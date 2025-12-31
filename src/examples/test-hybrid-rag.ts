import 'dotenv/config';
import { join } from 'path';
import { KGPopulator } from '../agents/KGPopulator.js';
import { QueryAgent } from '../agents/QueryAgent.js';
import { GroqLLM } from '../llm/GroqLLM.js';
import { createKG, loadSchema } from '../wrappers/GenericKG.js';
import { HotpotQAParser } from '../datasets/HotpotQAParser.js';

async function main() {
  try {
    console.log('HYBRID KG+RAG EVALUATION - HOTPOTQA\n');
    console.log('='.repeat(60));
    
    const groqKey = process.env.GROQ_API_KEY!;
    const llm = new GroqLLM([groqKey], 'llama-3.1-8b-instant');
    
    const schema = loadSchema('hotpotqa');
    const kg = createKG('hotpotqa');
    const populator = new KGPopulator(groqKey, kg, schema);
    const queryAgent = new QueryAgent(groqKey, kg, schema);

    const dataPath = join(process.cwd(), 'data', 'hotpotqa', 'hotpot_dev_distractor_v1.json');
    const questions = HotpotQAParser.parseFile(dataPath);
    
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
      
      const contextText = HotpotQAParser.getContextText(q);
      const truncatedContext = contextText.substring(0, 3000);
      
      console.log('\n⏳ Populating KG...');
      await populator.populateFromText(truncatedContext);
      
      console.log('🤔 Querying KG...');
      const kgResult = await queryAgent.query(q.question);
      
      const kgContext = `KNOWLEDGE GRAPH INSIGHTS:\n${JSON.stringify(kgResult.subGraph, null, 2)}\n\nRAW CONTEXT:\n${truncatedContext}`;
      
      console.log('💡 Generating hybrid answer...');
      const response = await llm.chat([
        {
          role: 'system',
          content: 'You are a helpful assistant. Answer based on both the knowledge graph and raw context.'
        },
        {
          role: 'user',
          content: `${kgContext}\n\nQuestion: ${q.question}\n\nAnswer concisely:`
        }
      ]);
      
      const systemAnswer = response.content.trim();
      console.log(`\n💡 Hybrid Answer: ${systemAnswer}`);
      
      const goldAnswer = q.answer.toLowerCase().trim();
      const answerLower = systemAnswer.toLowerCase().trim();
      
      const exactMatch = answerLower === goldAnswer;
      const partialMatch = answerLower.includes(goldAnswer) || goldAnswer.includes(answerLower);
      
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
      
      if (q.type === 'bridge') {
        results.bridgeQuestions.total++;
        if (exactMatch || partialMatch) results.bridgeQuestions.correct++;
      } else {
        results.comparisonQuestions.total++;
        if (exactMatch || partialMatch) results.comparisonQuestions.correct++;
      }
      
      kg.clear();
    }

    console.log('\n\n' + '='.repeat(60));
    console.log('📊 HYBRID KG+RAG RESULTS\n');
    console.log('OVERALL:');
    console.log(`  Total Questions: ${results.total}`);
    console.log(`  Correct: ${results.correct}`);
    console.log(`  Accuracy: ${((results.correct / results.total) * 100).toFixed(2)}%\n`);

  } catch (error) {
    console.error('❌ ERROR:', error);
  }
}

main();
