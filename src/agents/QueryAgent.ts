import { GroqLLM } from '../llm/GroqLLM.js';
import { GenericKG } from "../wrappers/GenericKG.js";
import { HybridRetriever } from "./HybridRetriever.js";
import { MockVectorStore } from "../kg-rag/MockVectorStore.js";
import type { Schema } from "../Schema.js";
import type { Node, Edge } from '../types.js';
import { RealVectorStore } from "../kg-rag/RealVectorStore.js";
export interface QueryResult {
  query: string;
  answer: string;
  entities: string[];
  subGraph: {
    nodes: Node[];
    edges: Edge[];
  };
  confidence: number;
  processingTime: number;
  retrievalMethod: 'graph' | 'vector' | 'hybrid';
}

export class QueryAgent {
  private llm: GroqLLM;
  private kg: GenericKG;
  private schema: Schema;
  private retriever:HybridRetriever | undefined;

  constructor(apiKey: string, kg: GenericKG, schema: Schema) {
    this.llm = new GroqLLM([apiKey], 'llama-3.1-8b-instant');
    this.kg = kg;
    this.schema = schema;
   
  }

  private async createRetriever():Promise<HybridRetriever>{
    const vectorStore = new RealVectorStore();
    await vectorStore.initialize();

    const snapshot=this.kg.toJSON();

    for(const node of snapshot.nodes){
      const text = `${node.props.name} ${JSON.stringify(node.props)}`;
      await vectorStore.addDocument(node.id,text,{type:node.label});
    }
    return new HybridRetriever(this.kg.getEngine(),vectorStore);
  }
  private async ensureRetriever(): Promise<void> {
  if (!this.retriever) {
    this.retriever = await this.createRetriever();
  }
}

  async query(question: string): Promise<QueryResult> {
    const startTime = Date.now();
    
    console.log(`\n Processing query: "${question}"\n`);
    await this.ensureRetriever();
    // Step 1: Extract entities from question
    console.log(' Step 1: Extracting entities from query...');
    const entities = await this.extractEntitiesFromQuery(question);
    console.log(`   Found entities: ${entities.join(', ')}\n`);

    // Step 2: Find seed nodes in KG
    console.log('Step 2: Finding seed nodes in Knowledge Graph...');
    const seedNodes = this.findEntityNodes(entities);
    const seedIds = seedNodes.map(n => n.id);
    console.log(`   Found ${seedNodes.length} seed nodes\n`);
     if (!this.retriever) throw new Error("Retriever failed to initialize");
    // Step 3: Hybrid retrieval
    console.log(' Step 3: Hybrid retrieval (Graph + Vector)...');
    const retrievalResult = await this.retriever!.retrieve(question, seedIds, {
      maxNodes: 20,
      graphDepth: 2,
      vectorK: 10,
      graphWeight: 0.6,
      vectorWeight: 0.4
    });
    
    console.log(`   Method: ${retrievalResult.method}`);
    console.log(`   Retrieved: ${retrievalResult.nodes.length} nodes, ${retrievalResult.edges.length} edges\n`);

    if (retrievalResult.nodes.length === 0) {
      return {
        query: question,
        answer: "I couldn't find any relevant information in the knowledge graph.",
        entities: entities,
        subGraph: { nodes: [], edges: [] },
        confidence: 0,
        processingTime: (Date.now() - startTime) / 1000,
        retrievalMethod: retrievalResult.method
      };
    }

    console.log(' Step 4: Filtering relevant relationships...');
    const filteredEdges = this.filterRelevantEdges(retrievalResult.edges, question);
    const subgraph = {
      nodes: retrievalResult.nodes,
      edges: filteredEdges
    };
    console.log(`   Filtered to ${filteredEdges.length} relevant edges\n`);

    console.log(' Step 5: Building context from graph...');
    const context = this.buildContext(subgraph, question);
    console.log(`   Context length: ${context.length} chars\n`);

    console.log(' Step 6: Generating answer with LLM...');
    const answer = await this.generateAnswer(question, context);
    console.log(`   Answer generated!\n`);

    const processingTime = (Date.now() - startTime) / 1000;

    return {
      query: question,
      answer: answer,
      entities: entities,
      subGraph: subgraph,
      confidence: this.calculateConfidence(subgraph, entities, retrievalResult.scores),
      processingTime: processingTime,
      retrievalMethod: retrievalResult.method
    };
  }

 private async extractEntitiesFromQuery(question: string): Promise<string[]> {
  const words = question.split(/\s+/);
  const keywords: string[] = [];
  
  for (const word of words) {
    const clean = word.replace(/[^a-zA-Z0-9]/g, '');
    
    if (clean.length > 2 && /^[A-Z]/.test(word)) {
      keywords.push(clean);
    }
  }
  
  const unique = [...new Set(keywords)].slice(0, 5);
  console.log(`   Simple keyword extraction: ${unique.join(', ')}`);
  
  return unique;
}


  private extractKeywords(text: string): string[] {
    const words = text.split(/\s+/);
    const keywords: string[] = [];

    for (const word of words) {
      const clean = word.replace(/[^a-zA-Z0-9]/g, '');
      if (clean.length > 3 && /[A-Z]/.test(clean)) {
        keywords.push(clean);
      }
    }
    return keywords;
  }

  private findEntityNodes(entities: string[]): Node[] {
    const snapshot = this.kg.toJSON();
    const foundNodes: Node[] = [];

    for (const entity of entities) {
      const normalized = entity.toLowerCase();

      for (const node of snapshot.nodes) {
        const nodeName = String(node.props.name || '').toLowerCase();

        if (
          nodeName === normalized ||
          nodeName.includes(normalized) ||
          normalized.includes(nodeName)
        ) {
          foundNodes.push(node);
        }
      }
    }
    return foundNodes;
  }

  private filterRelevantEdges(edges: Edge[], question: string): Edge[] {
    const lowerQuestion = question.toLowerCase();

    const isTreatment = /treat|cure|therapy|drug|medication/i.test(question);
    const isSideEffect = /side effect|adverse|reaction/i.test(question);
    const isCause = /cause|lead to|result in|associated with/i.test(question);
    const isFunction = /function|role|do|encode/i.test(question);

    if (isTreatment) {
      return edges.filter(e =>
        e.label.includes('treat') ||
        e.label.includes('inhibit') ||
        e.label.includes('prevent')
      );
    }

    if (isCause) {
      return edges.filter(e =>
        e.label.includes('cause') ||
        e.label.includes('associate')
      );
    }

    if (isSideEffect) {
      return edges.filter(e =>
        e.label.includes('side_effect')
      );
    }

    if (isFunction) {
      return edges.filter(e =>
        e.label.includes('encode') ||
        e.label.includes('regulate')
      );
    }

    return edges;
  }

 private buildContext(subgraph: { nodes: Node[]; edges: Edge[] }, question: string): string {
  let context = 'KNOWLEDGE GRAPH CONTEXT:\n\n';

  context += 'ENTITIES:\n';
  for (const node of subgraph.nodes) {
    context += `- ${node.props.name} (${node.label})`;
    
    if (Object.keys(node.props).length > 1) {
      const props = Object.entries(node.props)
        .filter(([key]) => key !== 'name')
        .map(([key, val]) => `${key}: ${val}`)
        .join(', ');
      context += ` [${props}]`;
    }
    context += '\n';
  }

  if (subgraph.edges.length > 0) {
    context += '\nRELATIONSHIPS:\n';
    for (const edge of subgraph.edges) {
      const source = subgraph.nodes.find(n => n.id === edge.from);
      const target = subgraph.nodes.find(n => n.id === edge.to);

      if (source && target) {
        context += `- ${source.props.name} ${edge.label.replace(/_/g, ' ')} ${target.props.name}\n`;
      }
    }
  }

  return context;
}


 private async generateAnswer(question: string, context: string): Promise<string> {
  try {
    // Detect if it's a multi-hop question
    const isMultiHop = this.isMultiHopQuestion(question);
    
    let systemPrompt: string;
    let userPrompt: string;
    
if (isMultiHop) {
  // Chain-of-thought for multi-hop - STRENGTHENED
  systemPrompt = `You are a precise multi-hop reasoning assistant.

⚠️ CRITICAL: Multi-hop questions require answering ALL parts of the question, not just the first part.
 
SPECIAL RULE FOR "WHAT YEARS" / "DURING WHAT" QUESTIONS:
If the question asks "what years", "during what timeframe", "when", etc., you MUST provide:
- Specific years/dates (e.g., "1969 until 1974")
- NOT just a person's name or administration name

❌ Wrong: "Nixon administration" (when asked for years)
✅ Correct: "1969 until 1974" or "from 1986 to 2013"

COMMON MISTAKES TO AVOID:
❌ Question: "What is X of Y?" → Wrong Answer: "Y is..." (stopped at identifying Y!)
✅ Question: "What is X of Y?" → Correct Answer: "X" (found Y, then found its X property!)

❌ Question: "Who did X during what years?" → Wrong: "Person Y" (forgot the years!)
✅ Question: "Who did X during what years?" → Correct: "1969-1974" or "Person Y from 1969-1974"

YOUR PROCESS:
1. Read the ENTIRE question carefully
2. Break it into sub-questions (what do I need to find?)
3. Answer each sub-question using the knowledge graph
4. The FINAL answer must address the LAST part of the question
5. Return ONLY the final answer (no reasoning steps shown)

EXAMPLES:

Question: "What is the fight song of the university in Lawrence, Kansas?"
Sub-questions:
  - Which university is in Lawrence, Kansas? → University of Kansas
  - What is the fight song of University of Kansas? → "Kansas Song"
Final Answer: Kansas Song

Question: "Roger Egeberg worked during what years?"
Sub-questions:
  - Who did Roger Egeberg work for? → President Nixon
  - What years did Nixon serve? → 1969-1974
Final Answer: 1969 until 1974

Question: "Which writer was from England?"
Sub-questions:
  - Is Henry Roth from England? → No (American)
  - Is Robert Erskine Childers from England? → Yes
Final Answer: Robert Erskine Childers

Now apply this reasoning to the actual question below.`;

  userPrompt = `${context}

Question: ${question}

Apply multi-hop reasoning step-by-step (internally), then provide ONLY your final answer:`;
}
 else {
      // Original prompt for simple questions
      systemPrompt = `You are a helpful assistant that answers questions based on knowledge graph data. Provide clear, concise answers.`;
      
      userPrompt = `${context}

Question: ${question}

Answer based on the knowledge graph above:`;
    }

    const response = await this.llm.chat([
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt }
    ]);

    return response.content || 'Unable to generate answer';
  } catch (error) {
    console.error('Answer generation error:', error);
    return 'Error generating answer';
  }
}

// Helper method to detect multi-hop questions
private isMultiHopQuestion(question: string): boolean {
  const multiHopPatterns = [
    /who .*(directed|wrote|created|portrayed|starred in).*(film|movie|book|series)/i,
    /what .*(position|role|job).*(person|man|woman|director|actor)/i,
    /which .*(company|organization).*(founded|created|produced).*(by|from)/i,
    /(where|when) .*(person|director|actor).*(who|that).*(directed|created)/i,
    /what .*(nationality|country).*(director|actor).*(who|that)/i
  ];
  
  return multiHopPatterns.some(pattern => pattern.test(question));
}


  private calculateConfidence(
    subgraph: { nodes: Node[]; edges: Edge[] },
    entitiesFound: string[],
    retrievalScores: Map<string, number>
  ): number {
    if (entitiesFound.length === 0) return 0;
    if (subgraph.nodes.length === 0) return 0.2;
    if (subgraph.edges.length === 0) return 0.4;

    const avgRetrievalScore = subgraph.nodes.length > 0
      ? Array.from(retrievalScores.values()).reduce((sum, s) => sum + s, 0) / subgraph.nodes.length
      : 0;

    const edgeScore = Math.min(subgraph.edges.length / 5, 1);
    const nodeScore = Math.min(subgraph.nodes.length / 10, 1);

    const confidence = (avgRetrievalScore * 0.3) + (edgeScore * 0.5) + (nodeScore * 0.2);

    if (subgraph.edges.length >= 3) {
      return Math.min(confidence + 0.1, 0.95);
    }

    return Math.max(confidence, 0.5);
  }

  async queryBatch(questions: string[]): Promise<QueryResult[]> {
    const results: QueryResult[] = [];
    for (const question of questions) {
      const result = await this.query(question);
      results.push(result);
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    return results;
  }

  async refreshRetriever(): Promise<void> {
    this.retriever =await this.createRetriever();
  }
  

  getCacheStats() {
    return this.llm.getCacheStats();
  }
}
