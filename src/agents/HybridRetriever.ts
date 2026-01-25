import type { Node, Edge, NodeId } from "../types.js";
import type { GraphEngine } from "../GraphEngine.js";
import { MockVectorStore } from "../kg-rag/MockVectorStore.js";
import { RealVectorStore } from "../kg-rag/RealVectorStore.js";

type VectorStoreType = RealVectorStore | MockVectorStore;

export interface RetrievalResult {
  nodes: Node[];
  edges: Edge[];
  scores: Map<NodeId, number>;
  method: 'graph' | 'vector' | 'hybrid';
  processingTime: number;
}

export interface HybridRetrievalOptions {
  maxNodes?: number;
  graphDepth?: number;
  vectorK?: number;
  graphWeight?: number;
  vectorWeight?: number;
  includeDisconnected?: boolean;
  superNodeThreshold?: number;
}

export class HybridRetriever {
  private graphEngine: GraphEngine;
  private vectorStore: VectorStoreType;
  private defaultOptions: Required<HybridRetrievalOptions>;

  constructor(graphEngine: GraphEngine, vectorStore: VectorStoreType) {
    this.graphEngine = graphEngine;
    this.vectorStore = vectorStore as any;
    this.defaultOptions = {
      maxNodes: 50,  // Increased default
      graphDepth: 2,
      vectorK: 20,
      graphWeight: 0.6,
      vectorWeight: 0.4,
      includeDisconnected: true,
      superNodeThreshold: 50
    };
  }

  async retrieve(
    query: string,
    seedNodeIds: NodeId[],
    options: HybridRetrievalOptions = {}
  ): Promise<RetrievalResult> {
    const startTime = Date.now();
    const opts = { ...this.defaultOptions, ...options };

    if (seedNodeIds.length === 0) {
      return this.vectorOnlyRetrieval(query, opts);
    }

    // 1. Run Graph Retrieval (Now with Bridge Boosting)
    const graphResult = this.graphBasedRetrieval(seedNodeIds, opts);
    
    // 2. Run Vector Retrieval
    const vectorResult = await this.vectorBasedRetrieval(query, opts);
    
    // 3. Merge results
    const merged = this.mergeAndRank(graphResult, vectorResult, opts);

    return {
      ...merged,
      method: 'hybrid',
      processingTime: (Date.now() - startTime) / 1000
    };
  }

  private graphBasedRetrieval(
    seedNodeIds: NodeId[],
    options: Required<HybridRetrievalOptions>
  ): { nodes: Node[]; edges: Edge[]; scores: Map<NodeId, number> } {
    
    // Fetch broad subgraph
    const subgraph = this.graphEngine.subgraph(seedNodeIds, {
      depth: options.graphDepth,
      maxNodes: options.maxNodes * 5 // Fetch more to allow for filtering
    });

    // --- SUPER-NODE FILTERING ---
    const nodeDegrees = new Map<NodeId, number>();
    for (const edge of subgraph.edges) {
        nodeDegrees.set(edge.from, (nodeDegrees.get(edge.from) || 0) + 1);
        nodeDegrees.set(edge.to, (nodeDegrees.get(edge.to) || 0) + 1);
    }

    // --- BRIDGE DETECTION (THE FIX) ---
    // We want to find nodes that connect multiple unique seed nodes.
    // These are "Intersection Points" and are critical for multi-hop QA.
    const seedReachable = new Map<NodeId, Set<NodeId>>(); // NodeID -> Set of SeedIDs that can reach it
    
    // Initialize seeds
    for(const seed of seedNodeIds) {
        seedReachable.set(seed, new Set([seed]));
    }

    // Propagate reachability (simplified 1-hop lookahead for speed)
    for(const edge of subgraph.edges) {
        const fromSeeds = seedReachable.get(edge.from);
        const toSeeds = seedReachable.get(edge.to);

        if(fromSeeds && seedNodeIds.includes(edge.from)) {
            if(!seedReachable.has(edge.to)) seedReachable.set(edge.to, new Set());
            fromSeeds.forEach(s => seedReachable.get(edge.to)!.add(s));
        }
        if(toSeeds && seedNodeIds.includes(edge.to)) {
            if(!seedReachable.has(edge.from)) seedReachable.set(edge.from, new Set());
            toSeeds.forEach(s => seedReachable.get(edge.from)!.add(s));
        }
    }

    const validNodeIds = new Set<NodeId>();
    const filteredNodes: Node[] = [];

    for (const node of subgraph.nodes) {
        const degree = nodeDegrees.get(node.id) || 0;
        
        // Filter Supernodes (unless they are seeds)
        if (degree > options.superNodeThreshold && !seedNodeIds.includes(node.id)) {
            continue; 
        }

        validNodeIds.add(node.id);
        filteredNodes.push(node);
    }

    const filteredEdges = subgraph.edges.filter(
        edge => validNodeIds.has(edge.from) && validNodeIds.has(edge.to)
    );

    // --- SCORING ---
    const scores = new Map<NodeId, number>();
    
    // BFS for basic distance scoring
    const queue: Array<{ nodeId: NodeId; distance: number }> = 
      seedNodeIds.filter(id => validNodeIds.has(id)).map(id => ({ nodeId: id, distance: 0 }));
    
    const visited = new Set<NodeId>(seedNodeIds);
    seedNodeIds.forEach(id => scores.set(id, 1.0));

    while (queue.length > 0) {
      const current = queue.shift()!;
      
      // Find neighbors
      const neighbors = filteredEdges
        .filter(e => e.from === current.nodeId || e.to === current.nodeId)
        .map(e => e.from === current.nodeId ? e.to : e.from);

      for (const neighborId of neighbors) {
        if (!visited.has(neighborId) && validNodeIds.has(neighborId)) {
          visited.add(neighborId);
          
          let score = 1.0 / (current.distance + 2); // Decay by distance

          // BRIDGE BOOST: If this node connects multiple seeds, Boost it!
          const reachingSeeds = seedReachable.get(neighborId);
          if(reachingSeeds && reachingSeeds.size > 1) {
             // 1.5x boost ensures it ranks higher than generic 1-hop neighbors
             score = score * 1.5; 
            //  console.log(` 🌉 Bridge Node Detected: ${neighborId} (Connects ${reachingSeeds.size} seeds)`);
          }

          scores.set(neighborId, Math.min(score, 1.0));
          
          if (current.distance + 1 < options.graphDepth) {
            queue.push({ nodeId: neighborId, distance: current.distance + 1 });
          }
        }
      }
    }

    return { nodes: filteredNodes, edges: filteredEdges, scores };
  }

  private async vectorBasedRetrieval(
    query: string,
    options: Required<HybridRetrievalOptions>
  ): Promise<{ nodes: Node[], scores: Map<NodeId, number> }> {
    const vectorResults = await this.vectorStore.search(query, undefined, options.vectorK);
    const snapshot = this.graphEngine.toJSON();
    const nodes: Node[] = [];
    const scores = new Map<NodeId, number>();

    for (const result of vectorResults) {
      const node = snapshot.nodes.find(n => n.id === result.nodeId);
      if (node) {
        nodes.push(node);
        scores.set(node.id, result.score);
      }
    }
    return { nodes, scores };
  }

  private async vectorOnlyRetrieval(
    query: string,
    options: Required<HybridRetrievalOptions>
  ): Promise<RetrievalResult> {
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

  private mergeAndRank(
    graphResult: { nodes: Node[]; edges: Edge[]; scores: Map<NodeId, number> },
    vectorResult: { nodes: Node[]; scores: Map<NodeId, number> },
    options: Required<HybridRetrievalOptions>
  ): { nodes: Node[]; edges: Edge[]; scores: Map<NodeId, number> } {
    
    const allNodes = new Map<NodeId, Node>();
    const combinedScores = new Map<NodeId, number>();

    // 1. Process Graph Scores
    for (const node of graphResult.nodes) {
      allNodes.set(node.id, node);
      combinedScores.set(node.id, (graphResult.scores.get(node.id) || 0) * options.graphWeight);
    }

    // 2. Process Vector Scores
    for (const node of vectorResult.nodes) {
      const vecScore = (vectorResult.scores.get(node.id) || 0) * options.vectorWeight;
      
      if (allNodes.has(node.id)) {
        // Boost significantly if found in both
        const current = combinedScores.get(node.id) || 0;
        combinedScores.set(node.id, current + vecScore + 0.2); // 0.2 Bonus for overlap
      } else if (options.includeDisconnected) {
        allNodes.set(node.id, node);
        combinedScores.set(node.id, vecScore);
      }
    }

    // 3. Sort
    const rankedNodes = Array.from(allNodes.values())
      .sort((a, b) => (combinedScores.get(b.id) || 0) - (combinedScores.get(a.id) || 0))
      .slice(0, options.maxNodes);

    const selectedNodeIds = new Set(rankedNodes.map(n => n.id));
    
    // 4. Clean Edges: Only keep edges between selected nodes
    const relevantEdges = graphResult.edges.filter(
      e => selectedNodeIds.has(e.from) && selectedNodeIds.has(e.to)
    );

    return {
      nodes: rankedNodes,
      edges: relevantEdges,
      scores: combinedScores
    };
  }

  async addToVectorStore(nodeId: NodeId, text: string, metadata: Record<string, unknown> = {}): Promise<void> {
    this.vectorStore.addDocument(nodeId, text, metadata);
  }
}