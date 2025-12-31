import { GenericKG } from '../wrappers/GenericKG.js';
import type { Node, NodeId } from '../types.js';
import { GroqLLM } from '../llm/GroqLLM.js';

interface EdgeCandidate {
  node1: Node;
  node2: Node;
  score: number;
}

interface PredictedEdge {
  type: string;
  strength: number;
  bidirectional: boolean;
  evidence: string;
}

export class EdgePredictor {
  private kg: GenericKG;
  private llm: GroqLLM;
  private embeddings: Map<NodeId, number[]>;

  constructor(kg: GenericKG, apiKey: string) {
    this.kg = kg;
    const apiKeys = apiKey.split(',').map(k => k.trim()).filter(k => k.length > 0);
    this.llm = new GroqLLM(apiKeys, 'llama-3.1-8b-instant');
    this.embeddings = new Map();
  }

  async predictMissingEdges(threshold: number = 0.7): Promise<number> {
    console.log('Stage 1: Initialize connectivity');
    const stage1Count = await this.stageOneConnectivity(threshold);

    console.log('Stage 2: Edge completion');
    const stage2Count = await this.stageTwoCompletion(threshold);

    return stage1Count + stage2Count;
  }

  private async stageOneConnectivity(threshold: number): Promise<number> {
    const alpha = 0.6, beta = 0, gamma = 0.4;
    return this.predictEdgesWithWeights(alpha, beta, gamma, threshold, false);
  }

  private async stageTwoCompletion(threshold: number): Promise<number> {
    const alpha = 0.6, beta = 0.3, gamma = 0.1;
    return this.predictEdgesWithWeights(alpha, beta, gamma, threshold, true);
  }

  private async predictEdgesWithWeights(
    alpha: number,
    beta: number,
    gamma: number,
    threshold: number,
    skipSameSubsection: boolean
  ): Promise<number> {
    const snapshot = this.kg.toJSON();
    await this.computeEmbeddings(snapshot.nodes);

    const candidates = this.generateCandidatePairs(snapshot.nodes, skipSameSubsection);
    const sortedCandidates: EdgeCandidate[] = [];

    for (const { node1, node2 } of candidates) {
      const score = this.computeScore(node1, node2, alpha, beta, gamma);
      if (score > threshold) {
        sortedCandidates.push({ node1, node2, score });
      }
    }

    sortedCandidates.sort((a, b) => b.score - a.score);

    let addedCount = 0;
    const maxEdges = 50;

    for (const candidate of sortedCandidates.slice(0, maxEdges)) {
      const verified = await this.verifyWithLLM(candidate.node1, candidate.node2);

      if (verified && verified.strength >= 6) {
        try {
          this.kg.addRelationship(
            verified.type,
            candidate.node1.id,
            candidate.node2.id,
            {
              confidence: verified.strength / 10,
              predicted: true,
              evidence: verified.evidence
            }
          );
          addedCount++;
          console.log(`Added: ${candidate.node1.props.name || candidate.node1.props.text} --[${verified.type}]--> ${candidate.node2.props.name || candidate.node2.props.text}`);
        } catch (error) {
        }
      }
    }

    return addedCount;
  }

  private async computeEmbeddings(nodes: Node[]): Promise<void> {
    console.log(`Computing embeddings for ${nodes.length} nodes...`);
    
    for (const node of nodes) {
      if (!this.embeddings.has(node.id)) {
        const text = `${node.props.name || node.props.text} ${JSON.stringify(node.props)}`;
        const embedding = this.textToSimpleEmbedding(text);
        this.embeddings.set(node.id, embedding);
      }
    }
  }

  private textToSimpleEmbedding(text: string): number[] {
    const words = text.toLowerCase().split(/\s+/).slice(0, 50);
    const embedding = new Array(128).fill(0);

    for (let i = 0; i < words.length; i++) {
      const word = words[i];      if (!word) continue;      for (let j = 0; j < Math.min(word.length, 20); j++) {
        const charCode = word.charCodeAt(j);
        const idx = (charCode + i * 7 + j * 3) % 128;
        embedding[idx] += 1;
      }
    }

    const magnitude = Math.sqrt(embedding.reduce((sum, val) => sum + val * val, 0));
    return embedding.map(val => magnitude > 0 ? val / magnitude : 0);
  }

  private computeScore(
    node1: Node,
    node2: Node,
    alpha: number,
    beta: number,
    gamma: number
  ): number {
    const semantic = this.cosineSimilarity(node1.id, node2.id);
    const structural = this.adamicAdarScore(node1, node2);
    const hierarchical = this.commonAncestors(node1, node2);

    return alpha * semantic + beta * structural + gamma * hierarchical;
  }

  private cosineSimilarity(id1: NodeId, id2: NodeId): number {
    const emb1 = this.embeddings.get(id1);
    const emb2 = this.embeddings.get(id2);

    if (!emb1 || !emb2) return 0;

    let dotProduct = 0;
    for (let i = 0; i < emb1.length && i < emb2.length; i++) {
      dotProduct += (emb1[i] || 0) * (emb2[i] || 0);
    }

    return Math.max(0, Math.min(1, dotProduct));
  }

  private adamicAdarScore(node1: Node, node2: Node): number {
    const neighbors1 = this.getNeighborIds(node1.id);
    const neighbors2 = this.getNeighborIds(node2.id);

    const commonNeighbors = neighbors1.filter(n => neighbors2.includes(n));

    if (commonNeighbors.length === 0) return 0;

    let score = 0;
    for (const neighborId of commonNeighbors) {
      const degree = this.getDegree(neighborId);
      if (degree > 1) {
        score += 1 / Math.log(degree);
      }
    }

    return Math.min(1, score / 5);
  }

  private commonAncestors(node1: Node, node2: Node): number {
    return 0.5;
  }

  private getNeighborIds(nodeId: NodeId): NodeId[] {
    const snapshot = this.kg.toJSON();
    const neighbors = new Set<NodeId>();

    for (const edge of snapshot.edges) {
      if (edge.from === nodeId) {
        neighbors.add(edge.to);
      } else if (edge.to === nodeId) {
        neighbors.add(edge.from);
      }
    }

    return Array.from(neighbors);
  }

  private getDegree(nodeId: NodeId): number {
    return this.getNeighborIds(nodeId).length;
  }

  private generateCandidatePairs(
    nodes: Node[],
    skipSameSubsection: boolean
  ): Array<{ node1: Node; node2: Node }> {
    const pairs: Array<{ node1: Node; node2: Node }> = [];
    const snapshot = this.kg.toJSON();
    const existingEdges = new Set<string>();

    for (const edge of snapshot.edges) {
      existingEdges.add(`${edge.from}-${edge.to}`);
      existingEdges.add(`${edge.to}-${edge.from}`);
    }

    for (let i = 0; i < nodes.length; i++) {
      const node1 = nodes[i];
      if (!node1) continue;
      for (let j = i + 1; j < nodes.length; j++) {
        const node2 = nodes[j];
        if (!node2) continue;
        const edgeKey = `${node1.id}-${node2.id}`;

        if (!existingEdges.has(edgeKey)) {
          pairs.push({ node1, node2 });
        }
      }
    }

    return pairs.slice(0, 200);
  }

  private async verifyWithLLM(node1: Node, node2: Node): Promise<PredictedEdge | null> {
    try {
      const response = await this.llm.chat([
        {
          role: 'system',
          content: `Evaluate if entities are related. Return ONLY valid JSON:
{
  "isRelevant": true/false,
  "type": "relationship_type",
  "strength": 0-10,
  "bidirectional": true/false,
  "evidence": "supporting text"
}

Relationship types: defeated_by, allied_with, located_in, part_of, started_in, ended_in, involved, caused_by, related_to`
        },
        {
          role: 'user',
          content: `Entity 1: ${node1.props.name || node1.props.text}
Properties: ${JSON.stringify(node1.props)}

Entity 2: ${node2.props.name || node2.props.text}
Properties: ${JSON.stringify(node2.props)}

Are they related? Relationship type and strength (0-10)?`
        }
      ]);

      const result = JSON.parse(response.content || '{}');

      if (!result.isRelevant || !result.strength) {
        return null;
      }

      return {
        type: result.type || 'RELATED_TO',
        strength: result.strength,
        bidirectional: result.bidirectional || false,
        evidence: result.evidence || ''
      };

    } catch (error) {
      return null;
    }
  }
}
