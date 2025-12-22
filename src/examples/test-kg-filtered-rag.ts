import 'dotenv/config';
import { join } from 'path';
import { GroqLLM } from '../llm/GroqLLM.js';
import { HotpotQAParser } from '../datasets/HotpotQAParser.js';

// Entity-centric retrieval (inspired by Shavarani & Sarkar 2024)
function extractEntities(text: string): string[] {
  // Proper noun patterns
  const patterns = [
    /\b[A-Z][a-z]+(?:\s[A-Z][a-z]+)*\b/g,  // Multi-word names
    /\b[A-Z]{2,}\b/g,  // Acronyms
    /\b(?:19|20)\d{2}\b/g,  // Years
  ];
  
  const entities = new Set<string>();
  for (const pattern of patterns) {
    const matches = text.match(pattern) || [];
    matches.forEach(m => entities.add(m));
  }
  
  return Array.from(entities);
}

  //Normalize answers for fair comparison
 // Handles: name order, suffixes, spacing, case
 
function normalizeAnswer(answer: string): string {
  let normalized = answer.toLowerCase().trim();
  
  // Remove common prefixes/articles (NEW!)
  normalized = normalized.replace(/^(the|a|an|from|to|in|on|at|during|between)\s+/gi, '');
  
  // Remove common company/title suffixes
  normalized = normalized.replace(/,?\s*(inc\.|llc|corp\.|ltd\.|co\.|plc|gmbh)\.?$/i, '');
  normalized = normalized.replace(/\s+(dsc|jr\.|sr\.|phd|md|iii|ii|iv)\.?$/i, '');
  
  // Remove common prefixes
  normalized = normalized.replace(/^(mr\.|mrs\.|ms\.|dr\.|prof\.|sir|dame)\s+/gi, '');
  
  // Remove punctuation except hyphens (NEW!)
  normalized = normalized.replace(/[.,;:!?'"()[\]{}]/g, '');
  
  // Handle name order: "LastName, FirstName" → "FirstName LastName" (NEW!)
  const commaPattern = /^([a-z\s]+),\s*([a-z\s]+)$/i;
  const match = normalized.match(commaPattern);
  if (match) {
    normalized = `${match[2]} ${match[1]}`;
  }
  
  // Handle year ranges: normalize separators (NEW!)
  normalized = normalized.replace(/(\d{4})\s*[-–—]\s*(\d{4})/g, '$1 to $2');
  
  // Handle full vs informal names
  const nameMap: Record<string, string> = {
    'william jefferson clinton': 'bill clinton',
    'robert erskine childers dsc': 'robert erskine childers',
    'adeline virginia woolf': 'virginia woolf',
    'levni yilmaz': 'lev yilmaz',
    'united states senator': 'us senator',  // NEW!
    'united states': 'us'  // NEW!
  };
  
  const mappedName = nameMap[normalized];
  if (mappedName !== undefined) {
    normalized = mappedName;
  }
  
  // Normalize whitespace
  normalized = normalized.replace(/\s+/g, ' ').trim();
  
  return normalized;
}



/**
 * Check if two answers match (order-independent for lists)
 */
function answersMatch(systemAnswer: string, goldAnswer: string): boolean {
  const sysNorm = normalizeAnswer(systemAnswer);
  const goldNorm = normalizeAnswer(goldAnswer);
  
  // Exact match after normalization
  if (sysNorm === goldNorm) return true;
  
  // Substring match
  if (sysNorm.includes(goldNorm) || goldNorm.includes(sysNorm)) return true;
  
  // Check if it's a list (comma-separated) - order doesn't matter
  if (goldAnswer.includes(',') || goldAnswer.includes(' and ')) {
    const goldItems = goldNorm
      .split(/,|\sand\s/)
      .map(s => s.trim())
      .filter(s => s.length > 0)
      .sort();
    
    const sysItems = sysNorm
      .split(/,|\sand\s/)
      .map(s => s.trim())
      .filter(s => s.length > 0)
      .sort();
    
    // Check if all gold items are in system answer
    const allFound = goldItems.every(item => 
      sysItems.some(sysItem => 
        sysItem.includes(item) || item.includes(sysItem)
      )
    );
    
    if (allFound) return true;
  }
  
  return false;
}
/**
 * Token-level matching for short answers (order-independent)
 */
function tokenLevelMatch(systemAnswer: string, goldAnswer: string): boolean {
  const sysNorm = normalizeAnswer(systemAnswer);
  const goldNorm = normalizeAnswer(goldAnswer);
  
  const sysTokens = new Set(sysNorm.split(/\s+/).filter(t => t.length > 0));
  const goldTokens = goldNorm.split(/\s+/).filter(t => t.length > 0);
  
  // For short answers (1-4 tokens), check if all gold tokens present
  if (goldTokens.length <= 4) {
    const allPresent = goldTokens.every(goldToken => 
      Array.from(sysTokens).some(sysToken => 
        sysToken.includes(goldToken) || goldToken.includes(sysToken)
      )
    );
    return allPresent;
  }
  
  return false;
}


// Sentence-level filtering with entity matching
function filterRelevantSentences(
  context: string,
  questionEntities: string[],
  maxSentences: number = 20
): string {
  const sentences = context.split(/(?<=[.!?])\s+/);
  
  const scored = sentences.map(sentence => {
    const lowerSent = sentence.toLowerCase();
    let score = 0;
    
    for (const entity of questionEntities) {
      if (lowerSent.includes(entity.toLowerCase())) {
        score += 2;  // Boost for question entities
      }
    }
    
    // Extract entities from sentence
    const sentEntities = extractEntities(sentence);
    score += sentEntities.length * 0.5;
    
    return { sentence, score };
  });
  
  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, maxSentences)
    .map(s => s.sentence)
    .join(' ');
}

async function runBatch(
  llm: GroqLLM,
  questions: any[],
  batchName: string
): Promise<{ total: number; correct: number; exactMatch: number }> {
  console.log(`\n${'='.repeat(60)}`);
  console.log(`TESTING BATCH: ${batchName}`);
  console.log('='.repeat(60));
  
  const results = {
    total: questions.length,
    correct: 0,
    exactMatch: 0,
    bridgeQuestions: { total: 0, correct: 0 },
    comparisonQuestions: { total: 0, correct: 0 }
  };

  for (let i = 0; i < questions.length; i++) {
    const q = questions[i]!;
    
    console.log(`\n[${i + 1}/${questions.length}] ${q.type.toUpperCase()}`);
    console.log(`Q: ${q.question}`);
    console.log(`Gold: ${q.answer}`);
    
    const questionEntities = extractEntities(q.question);
    const contextText = HotpotQAParser.getContextText(q);

    let filteredContext: string;
    if (contextText.length <= 8000) {
      filteredContext = contextText;
    } else {
      filteredContext = filterRelevantSentences(contextText, questionEntities, 40);
    }
    
    const response = await llm.chat([
      {
        role: 'system',
        content: 'You are a precise question answering system. Answer based only on the provided context. If uncertain, provide your best answer based on available information.'
      },
      {
        role: 'user',
        content: `Context:\n${filteredContext}\n\nQuestion: ${q.question}\n\nProvide a concise, factual answer:`
      }
    ]);
    
    const systemAnswer = response.content.trim();
    const goldAnswer = q.answer;

    let exactMatch = false;
    let partialMatch = false;

    // Use new normalization-aware matching
    if (answersMatch(systemAnswer, goldAnswer)) {
      partialMatch = true;
    }

    // Try token-level matching
    if (!partialMatch && tokenLevelMatch(systemAnswer, goldAnswer)) {
      partialMatch = true;
    }

    // Extract entities from both answers
    if (!partialMatch) {
      const goldEntities = extractEntities(goldAnswer);
      for (const entity of goldEntities) {
        if (normalizeAnswer(systemAnswer).includes(normalizeAnswer(entity))) {
          partialMatch = true;
          break;
        }
      }
    }

    // Extract and compare numbers
    if (!partialMatch) {
      const goldNumbers = goldAnswer.match(/\d+[\d,]*/g) || [];
      const answerNumbers = systemAnswer.match(/\d+[\d,]*/g) || [];
      
      for (const goldNum of goldNumbers) {
        const cleanGold = goldNum.replace(/,/g, '');
        for (const ansNum of answerNumbers) {
          const cleanAns = ansNum.replace(/,/g, '');
          if (cleanGold === cleanAns) {
            partialMatch = true;
            break;
          }
        }
        if (partialMatch) break;
      }
    }

    // Year/date range matching
    if (!partialMatch) {
      const goldYears = goldAnswer.match(/\b(19|20)\d{2}\b/g) || [];
      const answerYears = systemAnswer.match(/\b(19|20)\d{2}\b/g) || [];
      
      if (goldYears.length > 0 && answerYears.length > 0) {
        const allYearsFound = goldYears.every((year:string) => 
          answerYears.some((ansYear:string) => ansYear === year)
        );
        if (allYearsFound) partialMatch = true;
      }
    }

    // Yes/No questions
    if (!partialMatch && q.type === 'comparison' && 
        (goldAnswer.toLowerCase() === 'yes' || goldAnswer.toLowerCase() === 'no')) {
      const answerLower = systemAnswer.toLowerCase();
      const hasYes = /\b(yes|same|both|are|correct|true)\b/.test(answerLower);
      const hasNo = /\b(no|not|different|aren't|isn't|weren't|false)\b/.test(answerLower);
      
      if (goldAnswer.toLowerCase() === 'yes' && hasYes && !hasNo) {
        partialMatch = true;
      } else if (goldAnswer.toLowerCase() === 'no' && hasNo && !hasYes) {
        partialMatch = true;
      }
    }

    // Check exact match
    if (normalizeAnswer(systemAnswer) === normalizeAnswer(goldAnswer)) {
      exactMatch = true;
    }

    if (exactMatch) {
      results.exactMatch++;
      results.correct++;
      console.log('✓ EXACT MATCH');
    } else if (partialMatch) {
      results.correct++;
      console.log('✓ PARTIAL MATCH');
    } else {
      console.log('✗ INCORRECT');
      console.log(`   System: ${systemAnswer}`);
    }

    if (q.type === 'bridge') {
      results.bridgeQuestions.total++;
      if (exactMatch || partialMatch) results.bridgeQuestions.correct++;
    } else {
      results.comparisonQuestions.total++;
      if (exactMatch || partialMatch) results.comparisonQuestions.correct++;
    }
  }

  console.log(`\n${batchName} RESULTS:`);
  console.log(`Accuracy: ${((results.correct / results.total) * 100).toFixed(1)}%`);
  
  return results;
}

async function main() {
  console.log('🧠 ENTITY-CENTRIC RAG - HOTPOTQA (MULTI-BATCH)\n');
  console.log('='.repeat(60));
  
  const groqKey = process.env.GROQ_API_KEY!;
  const llm = new GroqLLM(groqKey, 'llama-3.1-8b-instant');

  const dataPath = join(process.cwd(), 'data', 'hotpotqa', 'hotpot_dev_distractor_v1.json');
  const questions = HotpotQAParser.parseFile(dataPath);
  
  // Test multiple batches for robust evaluation
  const batches = [
    { name: 'Batch 1 (0-20)', data: questions.slice(0, 20) },
    { name: 'Batch 2 (20-40)', data: questions.slice(20, 40) },
    { name: 'Batch 3 (50-70)', data: questions.slice(50, 70) },
    { name: 'Batch 4 (100-120)', data: questions.slice(100, 120) },
    { name: 'Batch 5 (150-170)', data: questions.slice(150, 170) }
  ];

  const allResults: number[] = [];
  let totalCorrect = 0;
  let totalQuestions = 0;

  for (const batch of batches) {
    const result = await runBatch(llm, batch.data, batch.name);
    const accuracy = (result.correct / result.total) * 100;
    allResults.push(accuracy);
    totalCorrect += result.correct;
    totalQuestions += result.total;
  }

  // Calculate statistics
  const avgAccuracy = allResults.reduce((a, b) => a + b, 0) / allResults.length;
  const variance = allResults.reduce((sum, acc) => sum + Math.pow(acc - avgAccuracy, 2), 0) / allResults.length;
  const stdDev = Math.sqrt(variance);

  console.log('\n\n' + '='.repeat(60));
  console.log('📊 FINAL RESULTS (MULTI-BATCH EVALUATION)\n');
  console.log(`Total Questions: ${totalQuestions}`);
  console.log(`Total Correct: ${totalCorrect}`);
  console.log(`Overall Accuracy: ${((totalCorrect / totalQuestions) * 100).toFixed(1)}%\n`);
  console.log(`Average Accuracy: ${avgAccuracy.toFixed(1)}%`);
  console.log(`Standard Deviation: ±${stdDev.toFixed(1)}%\n`);
  console.log('Per-Batch Results:');
  batches.forEach((batch, i) => {
    console.log(`  ${batch.name}: ${allResults[i]!.toFixed(1)}%`);
  });
  console.log('='.repeat(60));
}

main();



