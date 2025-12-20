import Groq from "groq-sdk";
import { GenericKG } from "../wrappers/GenericKG.js";
import { HybridRetriever } from "./HybridRetriever.js";
import { MockVectorStore } from "../kg-rag/MockVectorStore.js";
import type { Schema } from "../Schema.js";
import type { Node, Edge } from '../types.js';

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
  private groq: Groq;
  private kg: GenericKG;
  private schema: Schema;
  private retriever: HybridRetriever;
  private model: string = 'llama-3.1-8b-instant';

  constructor(apiKey: string, kg: GenericKG, schema: Schema) {
    this.groq = new Groq({ apiKey });
    this.kg = kg;
    this.schema = schema;
    
    // Initialize HybridRetriever
    this.retriever = this.createRetriever();
  }

  private createRetriever(): HybridRetriever {
    const vectorStore = new MockVectorStore();
    const snapshot = this.kg.toJSON();
    
    // Index all nodes for vector search
    for (const node of snapshot.nodes) {
      const text = `${node.props.name} ${JSON.stringify(node.props)}`;
      vectorStore.addDocument(node.id, text, { type: node.label });
    }
    
    return new HybridRetriever(this.kg.getEngine(), vectorStore);
  }

  
  async query(question: string): Promise<QueryResult> {
    const startTime = Date.now();
    
    console.log(`\n Processing query: "${question}"\n`);

    // Step 1: Extract entities from question
    console.log(' Step 1: Extracting entities from query...');
    const entities = await this.extractEntitiesFromQuery(question);
    console.log(`   Found entities: ${entities.join(', ')}\n`);

    // Step 2: Find seed nodes in KG
    console.log('Step 2: Finding seed nodes in Knowledge Graph...');
    const seedNodes = this.findEntityNodes(entities);
    const seedIds = seedNodes.map(n => n.id);
    console.log(`   Found ${seedNodes.length} seed nodes\n`);

    // Step 3: Hybrid retrieval (Graph + Vector)
    console.log(' Step 3: Hybrid retrieval (Graph + Vector)...');
    const retrievalResult = await this.retriever.retrieve(question, seedIds, {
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
    try {
      const entityTypes = this.schema.entityTypes.map(et => et.name).join(', ');
      
      const response = await this.groq.chat.completions.create({
        model: this.model,
        messages: [
          {
            role: 'system',
            content: `You are an entity extraction expert for the ${this.schema.domain} domain. Extract all entities of these types: ${entityTypes}. Return only entity names, one per line.`
          },
          {
            role: 'user',
            content: `Extract entities from this query: "${question}"`
          }
        ],
        temperature: 0.1,
        max_tokens: 200
      });

      const content = response.choices[0]?.message?.content || '';
      const entities = content
        .split('\n')
        .map(e => e.trim())
        .filter(e => e.length > 0 && !e.includes(':'))
        .map(e => e.replace(/^[-*.]\s*/, ''));

      return entities;
    } catch (error) {
      console.error('Entity extraction error:', error);
      return this.extractKeywords(question);
    }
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

      if (node.props.chromosome) {
        context += ` [Chromosome: ${node.props.chromosome}]`;
      }
      if (node.props.function) {
        context += ` [Function: ${node.props.function}]`;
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

   //Generate natural language answer using LLM
   
  private async generateAnswer(question: string, context: string): Promise<string> {
    try {
      const response = await this.groq.chat.completions.create({
        model: this.model,
        messages: [
          {
            role: 'system',
            content: `You are a knowledgeable ${this.schema.domain} AI assistant. Answer questions based ONLY on the provided knowledge graph context. Be concise, accurate, and cite entities from the context. If the context doesn't contain enough information, say so.`
          },
          {
            role: 'user',
            content: `${context}\n\nQUESTION: ${question}\n\nProvide a clear, concise answer based on the knowledge graph above.`
          }
        ],
        temperature: 0.3,
        max_tokens: 300
      });

      return response.choices[0]?.message?.content || 'Unable to generate answer';
    } catch (error) {
      console.error('Answer generation error:', error);
      return 'Error generating answer';
    }
  }

  
// Calculate confidence score for answer
   
  private calculateConfidence(
    subgraph: { nodes: Node[]; edges: Edge[] },
    entitiesFound: string[],
    retrievalScores: Map<string, number>
  ): number {
    if (entitiesFound.length === 0) return 0;
    if (subgraph.nodes.length === 0) return 0.2;
    if (subgraph.edges.length === 0) return 0.4;

    // Factor in retrieval scores
    const avgRetrievalScore = subgraph.nodes.length > 0
      ? Array.from(retrievalScores.values()).reduce((sum, s) => sum + s, 0) / subgraph.nodes.length
      : 0;

    const edgeScore = Math.min(subgraph.edges.length / 5, 1);
    const nodeScore = Math.min(subgraph.nodes.length / 10, 1);

    // Combine: retrieval (30%) + edges (50%) + nodes (20%)
    const confidence = (avgRetrievalScore * 0.3) + (edgeScore * 0.5) + (nodeScore * 0.2);

    if (subgraph.edges.length >= 3) {
      return Math.min(confidence + 0.1, 0.95);
    }

    return Math.max(confidence, 0.5);
  }

  
   // Batch querying
   
  async queryBatch(questions: string[]): Promise<QueryResult[]> {
    const results: QueryResult[] = [];
    for (const question of questions) {
      const result = await this.query(question);
      results.push(result);
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    return results;
  }

  
  refreshRetriever(): void {
    this.retriever = this.createRetriever();
  }
}
