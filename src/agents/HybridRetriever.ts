import type { GraphSnapshot, Node, Edge, NodeId } from "../types.js";
import type { GraphEngine } from "../GraphEngine.js";
import { MockVectorStore, type vectorResult } from "../kg-rag/MockVectorStore.js";
import { RealVectorStore ,type VectorResult } from "../kg-rag/RealVectorStore.js";
type VectorStoreType = RealVectorStore | MockVectorStore;
type VectorResultType = VectorResult | vectorResult;
export interface RetrievalResult {
  nodes: Node[];
  edges: Edge[];
  scores: Map<NodeId, number>;  // Node relevance scores
  method: 'graph' | 'vector' | 'hybrid';
  processingTime: number;
}

export interface HybridRetrievalOptions {
  maxNodes?: number;           // Max nodes to return (default: 20)
  graphDepth?: number;         // Graph traversal depth (default: 2)
  vectorK?: number;            // Vector search top-K (default: 10)
  graphWeight?: number;        // Weight for graph-based scores (0-1, default: 0.5)
  vectorWeight?: number;       // Weight for vector-based scores (0-1, default: 0.5)
  includeDisconnected?: boolean; // Include vector results not in graph neighborhood (default: true)
}

export class HybridRetriever {
  private graphEngine: GraphEngine;
  private vectorStore:VectorStoreType;
  private defaultOptions: Required<HybridRetrievalOptions>;

  constructor(graphEngine: GraphEngine, vectorStore: VectorStoreType) {
    this.graphEngine = graphEngine;
    this.vectorStore = vectorStore as any;
    this.defaultOptions = {
      maxNodes: 20,
      graphDepth: 2,
      vectorK: 10,
      graphWeight: 0.5,
      vectorWeight: 0.5,
      includeDisconnected: true
    };
  }

  /**
   * HYBRID RETRIEVAL - Combines graph traversal + vector search
   * 
   * Strategy:
   * 1. Find seed nodes from query entities
   * 2. Graph-based: Traverse KG from seeds (structured relationships)
   * 3. Vector-based: Semantic similarity search (contextual relevance)
   * 4. Merge + rank results using weighted scores
   */
  async retrieve(
    query: string,
    seedNodeIds: NodeId[],
    options: HybridRetrievalOptions = {}
  ): Promise<RetrievalResult> {
    const startTime = Date.now();
    const opts = { ...this.defaultOptions, ...options };

    // Validate inputs
    if (seedNodeIds.length === 0) {
      console.warn('  No seed nodes provided for hybrid retrieval');
      return this.vectorOnlyRetrieval(query, opts);
    }

    // Step 1: Graph-based retrieval (structural neighbors)
    const graphResult = this.graphBasedRetrieval(seedNodeIds, opts);

    // Step 2: Vector-based retrieval (semantic similarity)
    const vectorResult = await this.vectorBasedRetrieval(query, opts);

    // Step 3: Merge and rank
    const merged = this.mergeAndRank(graphResult, vectorResult, opts);

    return {
      ...merged,
      method: 'hybrid',
      processingTime: (Date.now() - startTime) / 1000
    };
  }

  /**
   * Graph-based retrieval: Traverse KG from seed nodes
   */
  private graphBasedRetrieval(
    seedNodeIds: NodeId[],
    options: Required<HybridRetrievalOptions>
  ): { nodes: Node[]; edges: Edge[]; scores: Map<NodeId, number> } {
    const snapshot = this.graphEngine.toJSON();
    
    // Use GraphEngine's subgraph method
    const subgraph = this.graphEngine.subgraph(seedNodeIds, {
      depth: options.graphDepth,
      maxNodes: options.maxNodes * 2  // Get more, will filter later
    });

    // Calculate graph-based scores (based on distance from seeds)
    const scores = new Map<NodeId, number>();
    
    // Seed nodes get score 1.0
    for (const seedId of seedNodeIds) {
      scores.set(seedId, 1.0);
    }

    // BFS to assign scores based on distance
    const visited = new Set<NodeId>(seedNodeIds);
    const queue: Array<{ nodeId: NodeId; distance: number }> = 
      seedNodeIds.map(id => ({ nodeId: id, distance: 0 }));

    while (queue.length > 0) {
      const current = queue.shift()!;
      
      // Find neighbors
      for (const edge of subgraph.edges) {
        let neighborId: NodeId | null = null;
        
        if (edge.from === current.nodeId && !visited.has(edge.to)) {
          neighborId = edge.to;
        } else if (edge.to === current.nodeId && !visited.has(edge.from)) {
          neighborId = edge.from;
        }

        if (neighborId) {
          visited.add(neighborId);
          const distance = current.distance + 1;
          const score = 1.0 / (distance + 1); // Decay by distance
          scores.set(neighborId, score);
          
          if (distance < options.graphDepth) {
            queue.push({ nodeId: neighborId, distance });
          }
        }
      }
    }

    return {
      nodes: subgraph.nodes,
      edges: subgraph.edges,
      scores
    };
  }

  //Vectr based retrieval

  private async vectorBasedRetrieval(
    query:string,
    options:Required<HybridRetrievalOptions>
  ):Promise<{nodes:Node[],scores:Map<NodeId,number>}>{
    const vectorResults =await this.vectorStore.search(query,undefined,options.vectorK);
    const snapshot = this.graphEngine.toJSON();
    const nodes:Node[]=[];
    const scores=new Map<NodeId,number>();


    for(const result of vectorResults){
      const node =snapshot.nodes.find(n=>n.id ===result.nodeId);
      if(node){
        nodes.push(node);
        scores.set(node.id,result.score);
      }
    }
    return {nodes,scores};
  }
 

  /**
   * Fallback: Vector-only retrieval when no seeds available
   */
  private async vectorOnlyRetrieval(
    query: string,
    options: Required<HybridRetrievalOptions>
  ):Promise< RetrievalResult> {
    const startTime = Date.now();
    const vectorResult = await this.vectorBasedRetrieval(query, options);

    return {
      nodes: vectorResult.nodes,
      edges: [],
      scores: vectorResult.scores,
      method: 'vector',
      processingTime: (Date.now() - startTime) / 1000
    };
  }

  /**
   * Merge graph + vector results with weighted scoring
   */
  private mergeAndRank(
    graphResult: { nodes: Node[]; edges: Edge[]; scores: Map<NodeId, number> },
    vectorResult: { nodes: Node[]; scores: Map<NodeId, number> },
    options: Required<HybridRetrievalOptions>
  ): { nodes: Node[]; edges: Edge[]; scores: Map<NodeId, number> } {
    
    const allNodes = new Map<NodeId, Node>();
    const combinedScores = new Map<NodeId, number>();

    // Add graph nodes
    for (const node of graphResult.nodes) {
      allNodes.set(node.id, node);
      const graphScore = graphResult.scores.get(node.id) || 0;
      combinedScores.set(node.id, graphScore * options.graphWeight);
    }

    // Add/merge vector nodes
    for (const node of vectorResult.nodes) {
      const vectorScore = vectorResult.scores.get(node.id) || 0;
      
      if (allNodes.has(node.id)) {
        // Node exists in both - add vector score
        const currentScore = combinedScores.get(node.id) || 0;
        combinedScores.set(node.id, currentScore + (vectorScore * options.vectorWeight));
      } else if (options.includeDisconnected) {
        // New node from vector search
        allNodes.set(node.id, node);
        combinedScores.set(node.id, vectorScore * options.vectorWeight);
      }
    }

    // Sort nodes by combined score
    const rankedNodes = Array.from(allNodes.values())
      .sort((a, b) => {
        const scoreA = combinedScores.get(a.id) || 0;
        const scoreB = combinedScores.get(b.id) || 0;
        return scoreB - scoreA;
      })
      .slice(0, options.maxNodes);

    // Filter edges to only include those between selected nodes
    const selectedNodeIds = new Set(rankedNodes.map(n => n.id));
    const relevantEdges = graphResult.edges.filter(
      e => selectedNodeIds.has(e.from) && selectedNodeIds.has(e.to)
    );

    return {
      nodes: rankedNodes,
      edges: relevantEdges,
      scores: combinedScores
    };
  }

  /**
   * Explain retrieval results (for debugging/transparency)
   */
  explainResults(result: RetrievalResult): string {
    let explanation = ` RETRIEVAL METHOD: ${result.method.toUpperCase()}\n`;
    explanation += `  Processing Time: ${result.processingTime.toFixed(3)}s\n\n`;
    
    explanation += ` RESULTS:\n`;
    explanation += `   Nodes: ${result.nodes.length}\n`;
    explanation += `   Edges: ${result.edges.length}\n\n`;
    
    explanation += ` TOP 5 NODES BY RELEVANCE:\n`;
    const topNodes = result.nodes.slice(0, 5);
    for (const node of topNodes) {
      const score = result.scores.get(node.id) || 0;
      explanation += `   ${score.toFixed(3)} - ${node.props.name} (${node.label})\n`;
    }

    return explanation;
  }

  /**
   * Update vector store with new documents
   */
  async addToVectorStore(nodeId: NodeId, text: string, metadata: Record<string, unknown> = {}):Promise< void> {
    this.vectorStore.addDocument(nodeId, text, metadata);
  }
}
