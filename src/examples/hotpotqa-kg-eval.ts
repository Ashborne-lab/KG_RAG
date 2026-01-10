import 'dotenv/config';
import { join } from 'path';
import { readFileSync } from 'fs';
import { GroqLLM } from '../llm/GroqLLM.js';
import { HotpotQAParser, type HotpotQAQuestion } from '../datasets/HotpotQAParser.js';
import type { GraphSnapshot } from '../types.js';


function normalizeAnswer(answer: string): string {
  let normalized = answer.toLowerCase().trim();
  // remove leading articles/prepositions, parentheticals and legal suffixes
  normalized = normalized.replace(/^(the|a|an|from|to|in|on|at|during|between)\s+/gi, '');
  normalized = normalized.replace(/\([^)]*\)/g, '');
  normalized = normalized.replace(/,?\s*(inc\.|llc|corp\.|ltd\.|co\.|plc|gmbh)\.?$/i, '');
  normalized = normalized.replace(/[.,;:!?'"\[\]{}]/g, '');
  // strip ordinal suffixes from numbers (1st -> 1)
  normalized = normalized.replace(/(\d+)(st|nd|rd|th)\b/g, '$1');
  normalized = normalized.replace(/\s+/g, ' ').trim();
  return normalized;
}


function answersMatch(systemAnswer: string, goldAnswer: string): boolean {
  const sysNorm = normalizeAnswer(systemAnswer);
  const goldNorm = normalizeAnswer(goldAnswer);
  
  if (sysNorm === goldNorm) return true;
  if (sysNorm.includes(goldNorm) || goldNorm.includes(sysNorm)) return true;
  
  return false;
}


function extractQuestionEntities(question: string): string[] {
  const entities = new Set<string>();
  
  const stopwords = new Set([
    'were', 'was', 'are', 'is', 'am', 'been', 'be', 'being',
    'have', 'has', 'had', 'do', 'does', 'did', 'done',
    'what', 'which', 'who', 'when', 'where', 'why', 'how',
    'the', 'a', 'an', 'and', 'or', 'but', 'if', 'then',
    'this', 'that', 'these', 'those', 'there', 'their',
    'can', 'could', 'would', 'should', 'may', 'might', 'must',
    'will', 'shall', 'to', 'of', 'in', 'on', 'at', 'by', 'for',
    'with', 'from', 'into', 'during', 'including', 'until',
    'against', 'among', 'throughout', 'despite', 'towards',
    'upon', 'concerning', 'about', 'across', 'after', 'against',
    'both', 'same', 'other'
  ]);
  
  const properNouns = question.match(/\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+)+\b/g) || [];
  properNouns.forEach(e => {
    const normalized = e.toLowerCase();
    if (!stopwords.has(normalized)) {
      entities.add(normalized);
    }
  });
  
  const acronyms = question.match(/\b[A-Z]{2,}\b/g) || [];
  acronyms.forEach(e => {
    const normalized = e.toLowerCase();
    if (!stopwords.has(normalized) && normalized.length > 1) {
      entities.add(normalized);
    }
  });
  
  const years = question.match(/\b(?:19|20)\d{2}\b/g) || [];
  years.forEach(e => entities.add(e));
  
  const numbers = question.match(/\b\d{2,}\b/g) || [];
  numbers.forEach(e => entities.add(e));
  
  const quotedTerms = question.match(/"([^"]+)"/g) || [];
  quotedTerms.forEach(e => {
    const cleaned = e.replace(/"/g, '').toLowerCase();
    if (!stopwords.has(cleaned)) {
      entities.add(cleaned);
    }
  });
  
  const words = question.split(/\s+/);
  for (let i = 1; i < words.length; i++) {
    const word = words[i];
    if (word && /^[A-Z][a-z]+$/.test(word)) {
      const normalized = word.toLowerCase();
      if (!stopwords.has(normalized) && 
          normalized.length > 3 && 
          !Array.from(entities).some(e => e.includes(normalized))) {
        entities.add(normalized);
      }
    }
  }
  
  const concepts = question.match(/\b(nationality|country|year|founded|born|directed|wrote|created|located|headquarters|population|album|film|university|championship)\b/gi) || [];
  concepts.forEach(e => {
    const normalized = e.toLowerCase();
    if (!stopwords.has(normalized)) {
      entities.add(normalized);
    }
  });
  
  const filtered = Array.from(entities).filter(e => !stopwords.has(e));
  
  return filtered;
}


function levenshteinDistance(a: string, b: string): number {
  const matrix: number[][] = [];
  for (let i = 0; i <= b.length; i++) {
    matrix[i] = [i];
  }
  for (let j = 0; j <= a.length; j++) {
    matrix[0]![j] = j;
  }
  for (let i = 1; i <= b.length; i++) {
    for (let j = 1; j <= a.length; j++) {
      if (b.charAt(i - 1) === a.charAt(j - 1)) {
        matrix[i]![j] = matrix[i - 1]![j - 1]!;
      } else {
        matrix[i]![j] = Math.min(
          matrix[i - 1]![j - 1]! + 1,
          matrix[i]![j - 1]! + 1,
          matrix[i - 1]![j]! + 1
        );
      }
    }
  }
  return matrix[b.length]![a.length]!;
}


function retrieveFromKG(
  snapshot: GraphSnapshot,
  questionEntities: string[],
  maxHops: number = 2
): string {
  const relevantNodes = new Set<string>();
  const relevantEdges = new Set<string>();
  
  for (const node of snapshot.nodes) {
    const nodeName = String(node.props.name || '').toLowerCase();
    
    for (const qEntity of questionEntities) {
      if (nodeName === qEntity) {
        relevantNodes.add(node.id);
        break;
      }
      
      if (nodeName.includes(qEntity) || qEntity.includes(nodeName)) {
        if (qEntity.length > 3) {
          relevantNodes.add(node.id);
          break;
        }
      }
      
      if (levenshteinDistance(nodeName, qEntity) <= 2 && qEntity.length > 4) {
        relevantNodes.add(node.id);
        break;
      }
    }
    
    for (const [key, value] of Object.entries(node.props)) {
      if (key === 'nationality' || key === 'country' || key === 'location') {
        const valueStr = String(value).toLowerCase();
        if (questionEntities.some(e => valueStr.includes(e) || e.includes(valueStr))) {
          relevantNodes.add(node.id);
        }
      }
    }
  }
  
  const visited = new Set(relevantNodes);
  let frontier = Array.from(relevantNodes);
  
  for (let hop = 0; hop < maxHops; hop++) {
    const nextFrontier: string[] = [];
    
    for (const nodeId of frontier) {
      for (const edge of snapshot.edges) {
        if (edge.from === nodeId || edge.to === nodeId) {
          relevantEdges.add(edge.id);
          
          const neighborId = edge.from === nodeId ? edge.to : edge.from;
          if (!visited.has(neighborId)) {
            visited.add(neighborId);
            nextFrontier.push(neighborId);
            relevantNodes.add(neighborId);
          }
        }
      }
    }
    
    frontier = nextFrontier;
    if (frontier.length === 0) break;
  }
  
  const limitedNodes = Array.from(relevantNodes).slice(0, 100);
  const limitedEdges = Array.from(relevantEdges).slice(0, 50);
  
  const contextParts: string[] = [];
  
  for (const nodeId of limitedNodes) {
    const node = snapshot.nodes.find(n => n.id === nodeId);
    if (node) {
      const name = node.props.name || '';
      const propsStr = Object.entries(node.props)
        .filter(([key]) => key !== 'name')
        .map(([key, value]) => `${key}: ${JSON.stringify(value)}`)
        .join(', ');
      contextParts.push(`Entity: ${name} (${propsStr})`);
    }
  }
  
  for (const edgeId of limitedEdges) {
    const edge = snapshot.edges.find(e => e.id === edgeId);
    if (edge) {
      const sourceNode = snapshot.nodes.find(n => n.id === edge.from);
      const targetNode = snapshot.nodes.find(n => n.id === edge.to);
      
      if (sourceNode && targetNode) {
        const sourceName = sourceNode.props.name || sourceNode.id;
        const targetName = targetNode.props.name || targetNode.id;
        contextParts.push(`Relationship: ${sourceName} --[${edge.label}]--> ${targetName}`);
      }
    }
  }
  
  return contextParts.join('\n');
}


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
        score += 2;
      }
    }
    
    const sentEntities = extractQuestionEntities(sentence);
    score += sentEntities.length * 0.5;
    
    return { sentence, score };
  });
  
  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, maxSentences)
    .map(s => s.sentence)
    .join(' ');
}


async function main() {
  console.log('KG-ENHANCED HOTPOTQA EVALUATION\n');
  console.log('='.repeat(60));
  
  const apiKeys = process.env.GROQ_API_KEY!.split(',').map(k => k.trim());
  
  const llm = new GroqLLM(apiKeys, 'llama-3.1-8b-instant');

  console.log('\nLoading HotpotQA Knowledge Graph...');
  const kgPath = join(process.cwd(), 'data', 'hotpotqa-kg.json');
  const kgData = readFileSync(kgPath, 'utf-8');
  const snapshot: GraphSnapshot = JSON.parse(kgData);
  console.log(`Loaded KG: ${snapshot.nodes.length} nodes, ${snapshot.edges.length} edges\n`);

  const dataPath = join(process.cwd(), 'data', 'hotpotqa', 'hotpot_dev_distractor_v1.json');
  const questions = HotpotQAParser.parseFile(dataPath);
  
  const testSet = questions.slice(0,50);
  
  let correct = 0;
  let bridgeCorrect = 0, bridgeTotal = 0;
  let comparisonCorrect = 0, comparisonTotal = 0;
  let kgUsed = 0, fallbackUsed = 0;

  for (let i = 0; i < testSet.length; i++) {
    const q = testSet[i]!;
    
    console.log(`\n[${i + 1}/${testSet.length}] ${q.type.toUpperCase()}`);
    console.log(`Q: ${q.question}`);
    console.log(`Gold: ${q.answer}`);
    
    const questionEntities = extractQuestionEntities(q.question);
    console.log(`Entities: ${questionEntities.join(', ')}`);
    
    const kgContext = retrieveFromKG(snapshot, questionEntities, 2);
    const kgFacts = kgContext.split('\n').filter(f => f.trim().length > 0);
    
    console.log(`KG context: ${kgFacts.length} facts`);
    
    let finalContext: string;
    let useKG = true;
    
    if (kgFacts.length < 5) {
      console.log('   KG too sparse, using full context fallback');
      const fullContext = HotpotQAParser.getContextText(q);
      finalContext = filterRelevantSentences(fullContext, questionEntities, 40);
      useKG = false;
      fallbackUsed++;
    } else {
      const fullContext = HotpotQAParser.getContextText(q);
      const additionalContext = filterRelevantSentences(fullContext, questionEntities, 20);
      finalContext = kgContext + '\n\nAdditional Context:\n' + additionalContext;
      kgUsed++;
    }
    
    const systemPrompt = useKG 
      ? `You are a precise question-answering system. Use the knowledge graph facts and context to answer.

CRITICAL RULES:
1. Match answer format to question type:
   - "Who?" → Person name only
   - "When?" or "What year?" → Year/date only
   - "Where?" → Location only
   - "Are both...?" → Yes/No only
   - "Which X...?" → Pick ONE specific answer

2. Pay attention to SCALE:
   - County vs Country population
   - State vs City location
   - Person vs Organization

3. Extract ONLY requested information, no explanations unless needed

4. If unsure, say "Unable to answer based on provided information"`
      : `You are a precise question-answering system. Answer based only on the provided context.

RULES:
1. Match answer format to question type
2. Be concise and specific
3. Extract ONLY what is asked
4. If unsure, say "Unable to answer"`;
    
    const response = await llm.chat([
      {
        role: 'system',
        content: systemPrompt
      },
      {
        role: 'user',
        content: useKG
          ? `Knowledge Graph Facts:\n${finalContext}\n\nQuestion: ${q.question}\n\nProvide a concise answer:`
          : `Context:\n${finalContext}\n\nQuestion: ${q.question}\n\nProvide a concise answer:`
      }
    ]);
    
    let systemAnswer = response.content.trim();

    if (q.type === 'bridge' && systemAnswer.length > 120 && !systemAnswer.toLowerCase().includes('unable')) {
      try {
        const refinement = await llm.chat([
          {
            role: 'system',
            content: 'Extract the shortest, most precise answer (1-15 words). No explanations.'
          },
          {
            role: 'user',
            content: `Question: ${q.question}\n\nFull answer: ${systemAnswer}\n\nConcise answer:`
          }
        ]);
        
        const refined = refinement.content.trim();
        if (refined && refined.length < systemAnswer.length && refined.length > 2) {
          systemAnswer = refined;
        }
      } catch (e) {
        // Keep original if refinement fails
      }
    }
    
    console.log(`System: ${systemAnswer}`);
    
    const isCorrect = answersMatch(systemAnswer, q.answer);
    
    if (isCorrect) {
      correct++;
      console.log('CORRECT');
    } else {
      console.log('INCORRECT');
    }
    
    if (q.type === 'bridge') {
      bridgeTotal++;
      if (isCorrect) bridgeCorrect++;
    } else {
      comparisonTotal++;
      if (isCorrect) comparisonCorrect++;
    }
  }

  console.log('\n\n' + '='.repeat(60));
  console.log('RESULTS\n');
  console.log(`Total: ${testSet.length}`);
  console.log(`Correct: ${correct}`);
  console.log(`Accuracy: ${((correct / testSet.length) * 100).toFixed(1)}%\n`);
  console.log(`Bridge: ${bridgeCorrect}/${bridgeTotal} (${((bridgeCorrect/bridgeTotal)*100).toFixed(1)}%)`);
  console.log(`Comparison: ${comparisonCorrect}/${comparisonTotal} (${((comparisonCorrect/comparisonTotal)*100).toFixed(1)}%)`);
  console.log(`\nRetrieval method:`);
  console.log(`  KG used: ${kgUsed}`);
  console.log(`  Fallback used: ${fallbackUsed}`);
  console.log('='.repeat(60));
}

main();
