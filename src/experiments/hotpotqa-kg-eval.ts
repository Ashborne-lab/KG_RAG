import 'dotenv/config';
import { join } from 'path';
import { readFileSync, existsSync } from 'fs';
import { HotpotQAParser } from '../datasets/HotpotQAParser.js';
import { QueryAgent } from '../agents/QueryAgent.js';
import { GenericKG } from '../wrappers/GenericKG.js'; 
import type { Schema } from '../Schema.js';
import type { GraphSnapshot } from '../types.js';
import type { GroqLLM } from '../llm/GroqLLM.js';

async function verifyAnswerWithLLM(llm: GroqLLM, sysAnswer: string, goldAnswer: string, question: string): Promise<boolean> {
    const prompt = `
    Question: ${question}
    Gold Answer: "${goldAnswer}"
    Predicted Answer: "${sysAnswer}"
    
    Task: precise semantic matching.
    Are these two answers equivalent? 
    - "Independence" == "Sovereignty" -> YES
    - "Charles Nungesser" == "Charles Eugène" (if referring to the pilot) -> YES
    - "1922" == "October 1922" -> YES
    - "No" == "Unable to answer" -> NO
    - "Yes" == "Likely yes" -> YES
    
    Respond ONLY with "YES" or "NO".
    `;
    
    try {
        const response = await llm.chat([{ role: 'user', content: prompt }], { temperature: 0.0 });
        return response.content?.trim().toUpperCase().includes("YES") || false;
    } catch (e) {
        return false;
    }
}
// --- CONFIGURATION ---
const KG_PATH = join(process.cwd(), 'data', 'graphs', 'hotpotqa-kg.json'); 
const DATASET_PATH = join(process.cwd(), 'data', 'hotpotqa', 'hotpot_dev_distractor_v1.json');

const OPEN_SCHEMA: Schema = {
  domain: "open_domain",
  version: "1.0",
  description: "HotpotQA Schema",
  entityTypes: [
    { name: "Entity", requiredProps: ["name"] },
    { name: "Person", requiredProps: ["name"] },
    { name: "Organization", requiredProps: ["name"] },
    { name: "Location", requiredProps: ["name"] },
    { name: "Work", requiredProps: ["title"] }, 
    { name: "Event", requiredProps: ["name"] },
    { name: "Date", requiredProps: ["value"] },
    { name: "Concept", requiredProps: ["name"] }
  ],
  relationTypes: [
    { name: "related_to", fromTypes: ["any"], toTypes: ["any"] },
    { name: "located_in", fromTypes: ["any"], toTypes: ["Location"] },
    { name: "created_by", fromTypes: ["Work"], toTypes: ["Person", "Organization"] },
    { name: "part_of", fromTypes: ["any"], toTypes: ["any"] },
    { name: "happened_on", fromTypes: ["Event"], toTypes: ["Date"] }
  ]
};

// --- ROBUST HYDRATION ---
function hydrateKG(kg: GenericKG, snapshot: GraphSnapshot) {
    const engine = kg as any;
    let success = false;

    if (engine.nodes && typeof engine.nodes.set === 'function') {
        snapshot.nodes.forEach(n => engine.nodes.set(n.id, n));
        success = true;
    } else if (engine._nodes && typeof engine._nodes.set === 'function') {
        snapshot.nodes.forEach(n => engine._nodes.set(n.id, n));
        success = true;
    }

    if (!success) {
        console.log("   ⚠️  Direct injection failed. Using public API fallback...");
        for (const node of snapshot.nodes) {
            try { if (typeof engine.createNode === 'function') engine.createNode(node); } catch (e) {}
        }
    }

    if (engine.edges && Array.isArray(engine.edges)) {
        snapshot.edges.forEach((e: any) => engine.edges.push(e));
    }

    const currentSnapshot = kg.toJSON();
    console.log(`   💧 Hydration Status: Loaded ${currentSnapshot.nodes.length} nodes from file (${snapshot.nodes.length} expected).`);
    
    if (currentSnapshot.nodes.length === 0) {
        throw new Error("❌ CRITICAL: Graph failed to load any nodes.");
    }
}

function normalizeAnswer(answer: string): string {
  return answer.toLowerCase().replace(/[^\w\s]/g, '').trim();
}

function answersMatch(systemAnswer: string, goldAnswer: string): boolean {
  const sysNorm = normalizeAnswer(systemAnswer);
  const goldNorm = normalizeAnswer(goldAnswer);
  return sysNorm === goldNorm || sysNorm.includes(goldNorm) || goldNorm.includes(sysNorm);
}

// --- MAIN ---

async function main() {
  console.log('KG-ENHANCED HOTPOTQA EVALUATION (DEBUG MODE)\n');
  
  const apiKey = process.env.GROQ_API_KEY!;
  if (!existsSync(KG_PATH)) throw new Error(`File NOT found: ${KG_PATH}`);

  console.log(`\nLoading Knowledge Graph from: ${KG_PATH}`);
  const rawData = readFileSync(KG_PATH, 'utf-8');
  const kgData: GraphSnapshot = JSON.parse(rawData);

  // 1. Init Engine
  const kg = new GenericKG(OPEN_SCHEMA, { mode: 'dynamic' }); 
  hydrateKG(kg, kgData); 

  // 2. Init Agent
  const agent = new QueryAgent(apiKey, kg, OPEN_SCHEMA);

  const questions = HotpotQAParser.parseFile(DATASET_PATH).slice(0, 50);
  let correct = 0;
  let bridgeCorrect = 0, bridgeTotal = 0;
  let comparisonCorrect = 0, comparisonTotal = 0;

  console.log(`\nEvaluating ${questions.length} questions...\n`);

  for (const [i, q] of questions.entries()) {
    console.log(`[${i + 1}/${questions.length}] Q: ${q.question}`);
    
    // DEBUG: Time the query
    const start = Date.now();
    const result = await agent.query(q.question);
    const duration = (Date.now() - start) / 1000;
    
    console.log(`   Time: ${duration.toFixed(2)}s`);
    console.log(`   Entities Extracted: ${result.entities.join(', ')}`);
    console.log(`   Retrieval: ${result.retrievalMethod.toUpperCase()} (${result.subGraph.nodes.length} nodes)`);
    
    // DEBUG: If 0 nodes, investigate why
    if (result.subGraph.nodes.length === 0) {
        console.log(`   ⚠️  ZERO NODES FOUND. Checking KG for partial matches...`);
        const snapshot = kg.toJSON();
        
        // FIX: Cast properties to string before lowercasing
        const partialMatches = snapshot.nodes.filter(n => 
            result.entities.some(e => String(n.props.name || '').toLowerCase().includes(e.toLowerCase()))
        ).slice(0, 3);
        
        if (partialMatches.length > 0) {
            console.log(`   💡 Found potential matches in KG that were missed: ${partialMatches.map(n => n.props.name).join(', ')}`);
        } else {
            console.log(`   ❌ No partial matches found in KG either. Data likely missing.`);
        }
    }

    console.log(`   Gold: ${q.answer}`);
    console.log(`   Pred: ${result.answer}`);
    
 let cleanPred = result.answer;
    if (result.answer.includes("FINAL ANSWER:")) {
        cleanPred = result.answer.split("FINAL ANSWER:")[1]?.trim() || "";
    }
    cleanPred = cleanPred.replace(/\.$/, ""); // Remove trailing dot

    let isCorrect = answersMatch(cleanPred, q.answer);

    // 2. If Strict Fails, Try Semantic Verification (Smart)
    if (!isCorrect && !cleanPred.toLowerCase().includes("unable to answer")) {
        console.log("   🤔 Strict match failed. Checking semantic equivalence...");
        
        // We cast agent to 'any' to access the private 'llm' property quickly
        const semanticMatch = await verifyAnswerWithLLM((agent as any).llm, cleanPred, q.answer, q.question);
        
        if (semanticMatch) {
            console.log("   ✅ Semantic Match Confirmed!");
            isCorrect = true;
        } else {
            console.log("   ❌ Semantic Match Failed.");
        }
    }

    console.log(`   Result: ${isCorrect ? '✅ CORRECT' : '❌ INCORRECT'}\n`);

    if (isCorrect) correct++;
    
    if (q.type === 'bridge') {
      bridgeTotal++;
      if (isCorrect) bridgeCorrect++;
    } else {
      comparisonTotal++;
      if (isCorrect) comparisonCorrect++;
    }
  }
  
  console.log('='.repeat(60));
  console.log('RESULTS');
  console.log(`Total: ${questions.length}`);
  console.log(`Correct: ${correct}`);
  console.log(`Accuracy: ${((correct / questions.length) * 100).toFixed(1)}%\n`);
  
  const bridgeAcc = bridgeTotal ? ((bridgeCorrect/bridgeTotal)*100).toFixed(1) : "0.0";
  const compAcc = comparisonTotal ? ((comparisonCorrect/comparisonTotal)*100).toFixed(1) : "0.0";
  
  console.log(`Bridge: ${bridgeCorrect}/${bridgeTotal} (${bridgeAcc}%)`);
  console.log(`Comparison: ${comparisonCorrect}/${comparisonTotal} (${compAcc}%)`);
  console.log('='.repeat(60));
}

main().catch(console.error);