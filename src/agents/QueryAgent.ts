import { GroqLLM } from '../llm/GroqLLM.js';
import { GenericKG } from "../wrappers/GenericKG.js";
import { HybridRetriever } from "./HybridRetriever.js";
import { EntityExtractor } from "./EntityExtractor.js";
import { RealVectorStore } from "../kg-rag/RealVectorStore.js";
import type { Schema } from "../Schema.js";
import type { Node, Edge, NodeId } from '../types.js';

export interface QueryResult {
  query: string;
  answer: string;
  entities: string[];
  subGraph: { nodes: Node[]; edges: Edge[]; };
  confidence: number;
  processingTime: number;
  retrievalMethod: 'graph' | 'vector' | 'hybrid';
}

export class QueryAgent {
  private llm: GroqLLM;
  private kg: GenericKG;
  private schema: Schema;
  private retriever: HybridRetriever | undefined;
  private entityExtractor: EntityExtractor;

  constructor(apiKey: string, kg: GenericKG, schema: Schema) {
    const apiKeys = apiKey.split(',').map(k => k.trim()).filter(k => k.length > 0);
    this.llm = new GroqLLM(apiKeys, 'llama-3.3-70b-versatile');
    this.kg = kg;
    this.schema = schema;
    this.entityExtractor = new EntityExtractor(apiKeys, schema);
  }

  private async createRetriever(): Promise<HybridRetriever> {
    const vectorStore = new RealVectorStore();
    await vectorStore.initialize();
    const snapshot = this.kg.toJSON();
    console.log(`   🏗️  Building Vector Store from ${snapshot.nodes.length} nodes...`);
    for (const node of snapshot.nodes) {
      const desc = node.props.enhancedDescription ? `Description: ${node.props.enhancedDescription}` : '';
      const text = `${node.props.name} (${node.label}) ${desc} ${JSON.stringify(node.props)}`;
      await vectorStore.addDocument(node.id, text, { type: node.label });
    }
    return new HybridRetriever(this.kg.getEngine(), vectorStore);
  }

  private async ensureRetriever(): Promise<void> {
    if (!this.retriever) {
      this.retriever = await this.createRetriever();
    }
  }

  async query(question: string): Promise<QueryResult> {
    const startTime = Date.now();
    console.log(`\n Processing query: "${question}"`);
    await this.ensureRetriever();

    // 1. Initial Extraction
    let entities = await this.entityExtractor.extractSearchTerms(question);
    
    // 2. First Retrieval (Hybrid)
    console.log(`   🔎 Hop 1: Searching for ${entities.join(', ')}...`);
    let seedNodes = this.findEntityNodesFuzzy(entities);
    let seedIds = seedNodes.map(n => n.id);
    
    let subGraph = await this.performRetrieval(question, seedIds);
    let context = this.buildContext(subGraph, question, seedIds);

    // 3. CHECK: Can we answer?
    const checkPrompt = `CONTEXT:
${context}

QUESTION: ${question}

TASK: Can you explicitly answer the question using ONLY the context above? 
If yes, output "YES". 
If no, identify ONE specific missing entity or concept to search for next.
Output format: "NO: [Search Term]"`;

    const checkResponse = await this.llm.chat([{ role: 'user', content: checkPrompt }], { temperature: 0.0 });
    const checkContent = checkResponse.content || "";

    // 4. SECOND HOP (The "Semantic" Fix)
    if (checkContent.toUpperCase().startsWith("NO") && !checkContent.includes("YES")) {
        const newSearchTerm = checkContent.replace("NO:", "").trim();
        console.log(`   🤔 Missing Info. Hop 2: Searching for inferred term "${newSearchTerm}"...`);
        
        // FIX: Try Fuzzy Match FIRST
        let newSeeds = this.findEntityNodesFuzzy([newSearchTerm]);
        let newSeedIds = newSeeds.map(n => n.id);
        
        // FIX: If Fuzzy fails, use VECTOR SEARCH (The Semantic Bridge)
        if (newSeedIds.length === 0 && this.retriever) {
             console.log(`   🧠 Fuzzy match failed. Using Vector Search for "${newSearchTerm}"...`);
             // Retrieve using pure vector search (passing empty seeds forces vector only)
             const vectorResult = await this.retriever.retrieve(newSearchTerm, [], {
                 vectorK: 5,
                 graphDepth: 0 // Just get the nodes, don't expand yet
             });
             newSeeds = vectorResult.nodes;
             newSeedIds = newSeeds.map(n => n.id);
        }

        if (newSeedIds.length > 0) {
            // Retrieve neighbors of the new found nodes
            const secondGraph = await this.performRetrieval(question, newSeedIds);
            
            // Merge Graphs
            const combinedNodes = [...subGraph.nodes, ...secondGraph.nodes];
            const combinedEdges = [...subGraph.edges, ...secondGraph.edges];
            
            // Deduplicate
            subGraph = {
                nodes: Array.from(new Map(combinedNodes.map(n => [n.id, n])).values()),
                edges: Array.from(new Map(combinedEdges.map(e => [e.id, e])).values())
            };
            
            // Rebuild context
            const allSeedIds = [...seedIds, ...newSeedIds];
            context = this.buildContext(subGraph, question, allSeedIds);
        } else {
            console.log(`   ❌ Could not find node for "${newSearchTerm}" even with Vector Search.`);
        }
    }

    // 5. Final Answer Generation
    const answer = await this.generateAnswer(question, context);

    return {
      query: question,
      answer: answer,
      entities: entities,
      subGraph: subGraph,
      confidence: 1.0,
      processingTime: (Date.now() - startTime) / 1000,
      retrievalMethod: 'hybrid'
    };
  }

  private async performRetrieval(question: string, seedIds: string[]) {
      if (!this.retriever) throw new Error("No retriever");
      
      const res = await this.retriever.retrieve(question, seedIds, {
        maxNodes: 100, 
        graphDepth: 2,
        vectorK: 15,
        graphWeight: 0.6,
        vectorWeight: 0.4,
        superNodeThreshold: 50
      });
      return { nodes: res.nodes, edges: res.edges };
  }

  private findEntityNodesFuzzy(entities: string[]): Node[] {
    const snapshot = this.kg.toJSON();
    const foundNodes: Node[] = [];
    const seen = new Set<string>();

    for (const entity of entities) {
      const target = entity.toLowerCase().trim();
      if (target.length < 2) continue;

      for (const node of snapshot.nodes) {
        if (seen.has(node.id)) continue;

        const nodeName = String(node.props.name || '').toLowerCase().trim();
        if (nodeName.includes(target) || target.includes(nodeName)) {
            foundNodes.push(node);
            seen.add(node.id);
            continue;
        }
        const dist = this.levenshtein(target, nodeName);
        const maxLen = Math.max(target.length, nodeName.length);
        if (dist <= maxLen * 0.2) {
            foundNodes.push(node);
            seen.add(node.id);
        }
      }
    }
    return foundNodes;
  }

 private levenshtein(a: string, b: string): number {
    const matrix: number[][] = [];
    for (let i = 0; i <= b.length; i++) {
        matrix[i] = new Array(a.length + 1).fill(0);
        matrix[i]![0] = i;
    }
    for (let j = 0; j <= a.length; j++) {
        matrix[0]![j] = j;
    }
    for (let i = 1; i <= b.length; i++) {
        for (let j = 1; j <= a.length; j++) {
            const cost = b.charAt(i - 1) === a.charAt(j - 1) ? 0 : 1;
            const val1 = matrix[i - 1]![j]! + 1;
            const val2 = matrix[i]![j - 1]! + 1;
            const val3 = matrix[i - 1]![j - 1]! + cost;
            matrix[i]![j] = Math.min(val1, Math.min(val2, val3));
        }
    }
    return matrix[b.length]![a.length]!;
  }

  private buildContext(subgraph: { nodes: Node[]; edges: Edge[] }, question: string, seedIds: NodeId[]): string {
    let context = 'KNOWLEDGE GRAPH FACTS:\n\n';
    context += 'ENTITIES FOUND:\n';
    for (const node of subgraph.nodes) {
      context += `- [${node.label}] ${node.props.name}`;
      const importantProps = ['description', 'title', 'year', 'date', 'location', 'nationality', 'role', 'context'];
      const details = Object.entries(node.props)
        .filter(([k]) => k !== 'name' && k !== 'enhancedDescription')
        .filter(([k]) => importantProps.some(p => k.toLowerCase().includes(p)))
        .map(([k, v]) => `${k}: ${v}`)
        .join(', ');
      if (details) context += ` (${details})`;
      context += '\n';
    }

    if (subgraph.edges.length > 0) {
      context += '\nRELATIONSHIPS:\n';
      const sortedEdges = [...subgraph.edges].sort((a, b) => {
        const aIsSeed = seedIds.includes(a.from) || seedIds.includes(a.to);
        const bIsSeed = seedIds.includes(b.from) || seedIds.includes(b.to);
        return (bIsSeed ? 1 : 0) - (aIsSeed ? 1 : 0);
      });

      for (const edge of sortedEdges) {
        const s = subgraph.nodes.find(n => n.id === edge.from);
        const t = subgraph.nodes.find(n => n.id === edge.to);
        if (s && t) {
          const evidence = edge.props.context ? ` (Evidence: "${edge.props.context}")` : '';
          context += `- ${s.props.name} --[${edge.label}]--> ${t.props.name}${evidence}\n`;
        }
      }
    }
    return context;
  }

 private async generateAnswer(question: string, context: string): Promise<string> {
    try {
        const systemPrompt = `You are a Hybrid RAG Assistant.
YOUR GOAL: Answer the question using a combination of the Knowledge Graph and your own knowledge.

CRITICAL INSTRUCTIONS:
1. **Priority #1 (Graph):** Use the provided FACTS to identify the correct ENTITIES and RELATIONSHIPS. You MUST base your logic on the graph.
2. **Priority #2 (Memory):** If the graph provides the correct Entity (e.g., "Sir Alex Ferguson") but is missing a specific detail (e.g., "dates" or "population"), use your internal knowledge to fill that gap.
3. **Do NOT Hallucinate Connections:** Do not invent relationships between people that aren't in the graph. Only fill in attributes for entities found in the graph.

FORMAT:
Reasoning: [Explain how the Graph connected the entities]
FINAL ANSWER: [The complete answer]`;

        const userPrompt = `FACTS:\n${context}\n\nQuestion: ${question}\n\nAnswer:`;

        const response = await this.llm.chat([
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt }
        ], { temperature: 0.1, max_tokens: 512 });

        return response.content || 'Unable to generate answer';
    } catch (error) {
        return 'Error generating answer';
    }
  }

  private calculateConfidence(subgraph: any, entities: any, scores: any) { return 1.0; }
  async queryBatch(q: any) { return []; } 
  async refreshRetriever() { this.retriever = await this.createRetriever(); }
  getCacheStats() { return this.llm.getCacheStats(); }
}