import { EntityExtractor, type ExtractedEntity } from './EntityExtractor.js';
import { RelationshipExtractor, type ExtractedRelationship } from './RelationshipExtractor.js';
import { GenericKG } from '../wrappers/GenericKG.js';
import type { Schema } from '../Schema.js';
import type { Node } from '../types.js';
import { HybridRetriever } from './HybridRetriever.js';
import { MockVectorStore } from '../kg-rag/MockVectorStore.js';
import type { ComprehensiveValidationResult } from './SemanticValidator.js';
import type { GraphEngine } from '../GraphEngine.js';
import Groq from 'groq-sdk';
import type { NodeId, EdgeId, GraphSnapshot } from '../types.js';
import { RegexEntityExtractor } from './RegexEntityExtractor.js';

export interface PopulationStats {
  totalEntities: number;
  addedEntities: number;
  skippedEntities: number;
  totalRelationships: number;
  addedRelationships: number;
  skippedRelationships: number;
  byType: Record<string, number>;
  byRelationType: Record<string, number>;
  processingTime: number;
}

export interface EnhancedProcessingOptions {
  useChunking?: boolean;
  useContextualEnrichment?: boolean;
  useRelationshipScoring?: boolean;
  useContextualConvolution?: boolean;
  chunkSize?: number;
  chunkOverlap?: number;
  minRelationshipStrength?: number;
  maxContextWindow?: number;
}

interface TextChunk {
  text: string;
  index: number;
  summary?: string;
}

interface EnrichedChunk extends TextChunk {
  summary: string;
  context: ChunkContext;
  entities?: ExtractedEntity[];
}

interface ChunkContext {
  adjacentSummaries: string[];
  position: number;
  totalChunks: number;
}

interface EntityPair {
  entity1: ExtractedEntity;
  entity2: ExtractedEntity;
  sharedContext: string;
  proximity: number;
}

interface ScoredRelationship extends ExtractedRelationship {
  strength: number;
  evidence?: string;
  bidirectional?: boolean;
}

export class KGPopulator {
  private entityExtractor: EntityExtractor | RegexEntityExtractor;
  private relationshipExtractor: RelationshipExtractor;
  private kg: GenericKG;
  private schema: Schema;
  private entityIdMap: Map<string, string>;
  
  // FIX: Array of clients for rotation
  private groqClients: Groq[];
  private currentClientIndex: number = 0;
  private apiKeys: string[];

  constructor(
    apiKey: string,
    kg: GenericKG,
    schema: Schema,
    customEntityExtractor?: EntityExtractor | RegexEntityExtractor
  ) {
    this.kg = kg;
    this.schema = schema;

    this.apiKeys = apiKey.split(',').map(k => k.trim()).filter(k => k.length > 0);

    // FIX: Initialize ALL keys as clients
    this.groqClients = this.apiKeys.map(key => new Groq({ apiKey: key }));
    console.log(`🔌 Initialized ${this.groqClients.length} Groq clients for heavy rotation.`);

    if (customEntityExtractor) {
      this.entityExtractor = customEntityExtractor;
      console.log('🔧 Using custom entity extractor (RegexEntityExtractor)');
    } else {
      this.entityExtractor = new EntityExtractor(this.apiKeys, schema);
      console.log('🔧 Using default EntityExtractor');
    }

    this.relationshipExtractor = new RelationshipExtractor(this.apiKeys, schema);
    this.entityIdMap = new Map();
  }

  // FIX: Rotation Helper
  private getClient(): Groq {
    const client = this.groqClients[this.currentClientIndex];
    this.currentClientIndex = (this.currentClientIndex + 1) % this.groqClients.length;
    return client!;
  }

  async populateFromText(text: string): Promise<PopulationStats> {
    const startTime = Date.now();
    const MAX_CHARS = 7000;
    let processedText = text;

    if (text.length > MAX_CHARS) {
      console.log(`  Context too long (${text.length} chars), truncating to ${MAX_CHARS}...`);
      processedText = text.substring(0, MAX_CHARS);
    }

    console.log('📊 Extracting entities...');
    const entities = await this.entityExtractor.extractWithProperties(processedText);

    console.log('🔗 Extracting relationships...');
    const relationships = await this.relationshipExtractor.extract(text);

    const stats: PopulationStats = {
      totalEntities: entities.length,
      addedEntities: 0,
      skippedEntities: 0,
      totalRelationships: relationships.length,
      addedRelationships: 0,
      skippedRelationships: 0,
      byType: {},
      byRelationType: {},
      processingTime: 0
    };

    console.log('➕ Adding entities to KG...');
    for (const entity of entities) {
      const nodeId = this.addEntityToKG(entity);

      if (nodeId) {
        stats.addedEntities++;
        stats.byType[entity.type] = (stats.byType[entity.type] || 0) + 1;
        this.entityIdMap.set(this.normalizeLookupName(entity.text), nodeId);
        console.log(`   ✅ Added: ${entity.text} (${entity.type})`);
      } else {
        stats.skippedEntities++;
        console.log(`   ⏭️  Skipped: ${entity.text} (${entity.type})`);
      }
    }

    console.log('🔗 Adding relationships to KG...');
    for (const rel of relationships) {
      const added = this.addRelationshipToKG(rel);

      if (added) {
        stats.addedRelationships++;
        stats.byRelationType[rel.relationship] = (stats.byRelationType[rel.relationship] || 0) + 1;
      } else {
        stats.skippedRelationships++;
      }
    }

    stats.processingTime = (Date.now() - startTime) / 1000;
    return stats;
  }

  async populateFromTextEnhanced(
    text: string,
    options: EnhancedProcessingOptions = {}
  ): Promise<PopulationStats> {
    const startTime = Date.now();
    const defaultOptions: Required<EnhancedProcessingOptions> = {
      useChunking: true,
      useContextualEnrichment: true,
      useRelationshipScoring: true,
      useContextualConvolution: true,
      chunkSize: 2000,
      chunkOverlap: 200,
      minRelationshipStrength: 0.6,
      maxContextWindow: 2,
      ...options
    };

    console.log('🚀 Enhanced KG Population Started...');
    console.log(`   Options: ${JSON.stringify(defaultOptions, null, 2)}`);

    // Step 1: Segment text into chunks
    const chunks = defaultOptions.useChunking
      ? await this.segmentText(text, defaultOptions.chunkSize, defaultOptions.chunkOverlap)
      : [{ text, index: 0 }];

    console.log(`📄 Created ${chunks.length} chunks`);

    // Step 2: Enrich chunks with context
    const enrichedChunks = defaultOptions.useContextualEnrichment
      ? await this.enrichChunksWithContext(chunks, defaultOptions.maxContextWindow)
      : chunks.map(c => ({ ...c, summary: c.text, context: { adjacentSummaries: [], position: c.index, totalChunks: chunks.length } }));

    console.log('✨ Chunks enriched with contextual summaries');

    // Step 3: Extract entities from enriched chunks
    console.log('📊 Extracting entities from enriched context...');
    const allEntities: ExtractedEntity[] = [];

    for (const chunk of enrichedChunks) {
      const entities = await this.entityExtractor.extractWithProperties(chunk.summary);
      entities.forEach(e => {
        (e as any).rawContext = chunk.text;
        (e as any).chunkIndex = chunk.index;
      });
      allEntities.push(...entities);
      if ('entities' in chunk) {
        (chunk as EnrichedChunk).entities = entities;
      }
    }

    // Step 4: Extract relationships with scoring
    console.log('🔗 Extracting scored relationships...');
    const relationships = defaultOptions.useRelationshipScoring
      ? await this.extractScoredRelationships(allEntities, enrichedChunks, defaultOptions.minRelationshipStrength)
      : await this.relationshipExtractor.extract(text);

    // Initialize stats
    const stats: PopulationStats = {
      totalEntities: allEntities.length,
      addedEntities: 0,
      skippedEntities: 0,
      totalRelationships: relationships.length,
      addedRelationships: 0,
      skippedRelationships: 0,
      byType: {},
      byRelationType: {},
      processingTime: 0
    };

    // Step 5: Add entities to KG
    console.log('➕ Adding entities to KG...');
    for (const entity of allEntities) {
      const nodeId = this.addEntityToKG(entity);

      if (nodeId) {
        stats.addedEntities++;
        stats.byType[entity.type] = (stats.byType[entity.type] || 0) + 1;
        this.entityIdMap.set(this.normalizeLookupName(entity.text), nodeId);
        console.log(`   ✅ Added: ${entity.text} (${entity.type})`);
      } else {
        stats.skippedEntities++;
      }
    }

    // Step 6: Contextual convolution (enhance entity descriptions)
    if (defaultOptions.useContextualConvolution && stats.addedEntities > 0) {
      console.log('🔄 Performing contextual convolution...');
      await this.performContextualConvolution(allEntities, relationships as ScoredRelationship[]);
    }

    // Step 7: Add relationships to KG
    console.log('🔗 Adding relationships to KG...');
    for (const rel of relationships) {
      const added = this.addRelationshipToKG(rel);

      if (added) {
        stats.addedRelationships++;
        stats.byRelationType[rel.relationship] = (stats.byRelationType[rel.relationship] || 0) + 1;
      } else {
        stats.skippedRelationships++;
      }
    }

    stats.processingTime = (Date.now() - startTime) / 1000;
    console.log(`✅ Enhanced population completed in ${stats.processingTime.toFixed(2)}s`);

    return stats;
  }

  private async segmentText(
    text: string,
    chunkSize: number,
    overlap: number
  ): Promise<TextChunk[]> {
    const chunks: TextChunk[] = [];
    let start = 0;
    let index = 0;

    while (start < text.length) {
      const end = Math.min(start + chunkSize, text.length);
      const chunkText = text.substring(start, end);

      chunks.push({
        text: chunkText,
        index: index++
      });

      start += chunkSize - overlap;
    }

    return chunks;
  }

  private async enrichChunksWithContext(
    chunks: TextChunk[],
    windowSize: number
  ): Promise<EnrichedChunk[]> {
    const enrichedChunks: EnrichedChunk[] = [];

    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i];
      if (!chunk) continue;

      const adjacentSummaries: string[] = [];
      for (let j = Math.max(0, i - windowSize); j < Math.min(chunks.length, i + windowSize + 1); j++) {
        const adjacentChunk = chunks[j];
        if (j !== i && adjacentChunk?.summary) {
          adjacentSummaries.push(adjacentChunk.summary);
        }
      }

      const context: ChunkContext = {
        adjacentSummaries,
        position: i,
        totalChunks: chunks.length
      };

      const summary = await this.generateContextAwareSummary(chunk.text, context);

      enrichedChunks.push({
        text: chunk.text,
        index: chunk.index,
        summary,
        context
      });

      if (chunk) {
        chunk.summary = summary;
      }
    }

    return enrichedChunks;
  }

  private async generateContextAwareSummary(
    text: string,
    context: ChunkContext
  ): Promise<string> {
    try {
      const contextInfo = context.adjacentSummaries.length > 0
        ? `Context from adjacent sections: ${context.adjacentSummaries.join('; ')}`
        : 'No adjacent context available.';

      // FIX: Use getClient()
      const response = await this.getClient().chat.completions.create({
        messages: [
          {
            role: 'system',
            content: `You are a knowledge extraction expert for building knowledge graphs. Generate a concise summary focusing on:
1. Key entities (people, organizations, concepts, locations) with their aliases
2. Temporal information (dates, events, sequences)
3. Relationships between entities (hierarchical, causal, associative)
4. Comparative facts and quantitative data
5. Domain-specific terminology

${contextInfo}

Output format:
- Preserve original entity names and aliases
- Indicate relationship direction and type
- Include quantitative data for comparisons
- Keep summary under 300 words`
          },
          {
            role: 'user',
            content: text
          }
        ],
        model: 'llama-3.1-8b-instant',
        temperature: 0.3,
        max_tokens: 512
      });

      return response.choices[0]?.message?.content || text.substring(0, 500);
    } catch (error) {
      console.warn('⚠️  Summary generation failed, using original text:', error);
      return text.substring(0, 500);
    }
  }

  // NEW: Extract relationships with strength scoring
  private async extractScoredRelationships(
    entities: ExtractedEntity[],
    chunks: EnrichedChunk[],
    minStrength: number
  ): Promise<ScoredRelationship[]> {
    const relationships: ScoredRelationship[] = [];

    // Generate candidate pairs based on proximity
    const pairs = this.generateCandidatePairs(entities, chunks);
    console.log(`   Generated ${pairs.length} candidate pairs`);

    // Process one pair at a time with longer delays to respect shared rate limits
    const batchSize = 1; // Process 1 pair at a time (shared rate limit across all keys in same org)
    for (let i = 0; i < pairs.length; i += batchSize) {
      const batch = pairs.slice(i, i + batchSize);
      const results = await Promise.all(
        batch.map(pair => this.scoreRelationshipWithRetry(pair))
      );

      relationships.push(
        ...results.filter((r): r is ScoredRelationship => r !== null && r.strength >= minStrength)
      );

      console.log(`   Processed ${Math.min(i + batchSize, pairs.length)}/${pairs.length} pairs, found ${relationships.length} relationships`);

      // Add delay between requests to respect shared rate limits (6000 TPM across all keys)
      if (i + batchSize < pairs.length) {
        await this.delay(1000); // FIX: Reduced delay to 1s since we are rotating keys
      }
    }

    return relationships;
  }

  private generateCandidatePairs(
    entities: ExtractedEntity[],
    chunks: EnrichedChunk[]
  ): EntityPair[] {
    const pairs: EntityPair[] = [];

    const entityChunks = new Map<string, Set<number>>();
    entities.forEach(entity => {
      const chunkIndices = (entity as any).chunkIndex !== undefined
        ? new Set([(entity as any).chunkIndex])
        : new Set<number>();
      entityChunks.set(entity.text, chunkIndices);
    });

    for (let i = 0; i < entities.length; i++) {
      for (let j = i + 1; j < entities.length; j++) {
        const entity1 = entities[i];
        const entity2 = entities[j];

        if (!entity1 || !entity2) continue;

        const e1Chunks = entityChunks.get(entity1.text) || new Set();
        const e2Chunks = entityChunks.get(entity2.text) || new Set();

        const hasProximity = Array.from(e1Chunks).some(c1 =>
          Array.from(e2Chunks).some(c2 => Math.abs(c1 - c2) <= 2)
        );

        if (hasProximity) {
          const sharedChunkIndices = new Set([...e1Chunks, ...e2Chunks]);
          const sharedChunks = chunks.filter(c => sharedChunkIndices.has(c.index));

          pairs.push({
            entity1,
            entity2,
            sharedContext: sharedChunks.map(c => c.summary).join(' '),
            proximity: this.calculateProximity(e1Chunks, e2Chunks)
          });
        }
      }
    }

    return pairs.sort((a, b) => a.proximity - b.proximity).slice(0, 100);
  }

  // NEW: Calculate proximity between entity chunk sets
  private calculateProximity(chunks1: Set<number>, chunks2: Set<number>): number {
    let minDist = Infinity;
    for (const c1 of chunks1) {
      for (const c2 of chunks2) {
        minDist = Math.min(minDist, Math.abs(c1 - c2));
      }
    }
    return minDist;
  }

  private async scoreRelationshipWithRetry(
    pair: EntityPair,
    attempt: number = 0
  ): Promise<ScoredRelationship | null> {
    const maxAttempts = 3;
    const maxBackoff = 8000; // Max 8 seconds

    try {
      return await this.scoreRelationship(pair);
    } catch (error: any) {
      if (error.status === 429 && attempt < maxAttempts) {
        // Rate limited - calculate backoff
        const retryAfter = error.headers?.['retry-after'];
        const backoffMs = retryAfter ? parseInt(retryAfter) * 1000 : Math.min(1000 * Math.pow(2, attempt), maxBackoff);

        console.warn(`⚠️  Rate limited, retrying in ${backoffMs}ms (attempt ${attempt + 1}/${maxAttempts})`);
        await this.delay(backoffMs);

        return this.scoreRelationshipWithRetry(pair, attempt + 1);
      }

      // Other errors or max attempts reached
      console.error(`❌ Relationship scoring failed for ${pair.entity1.text} -> ${pair.entity2.text}: ${error.message}`);
      return null;
    }
  }

  private async scoreRelationship(pair: EntityPair): Promise<ScoredRelationship | null> {
    try {
      // FIX: Use getClient()
      const response = await this.getClient().chat.completions.create({
        messages: [
          {
            role: 'system',
            content: `You are a relationship extraction expert. Analyze the relationship between two entities.

Output ONLY valid JSON:
{
  "isRelevant": true/false,
  "type": "relationship_type",
  "description": "detailed description",
  "strength": 0-10,
  "reasoning": "explanation",
  "directionality": "forward"|"backward"|"bidirectional",
  "evidenceSpan": "exact text supporting this relation"
}

Relationship types: works_for, located_in, causes, part_of, related_to, compares_to, depends_on, created_by`
          },
          {
            role: 'user',
            content: `Entity 1: ${pair.entity1.text} (${pair.entity1.type})
Properties: ${JSON.stringify(pair.entity1.properties)}

Entity 2: ${pair.entity2.text} (${pair.entity2.type})
Properties: ${JSON.stringify(pair.entity2.properties)}

Shared context: ${pair.sharedContext.substring(0, 500)}`
          }
        ],
        model: 'llama-3.1-8b-instant',
        temperature: 0.2,
        response_format: { type: 'json_object' }
      });

      const result = JSON.parse(response.choices[0]?.message?.content || '{}');

      if (!result.isRelevant || !result.strength || result.strength < 6) {
        return null;
      }

      return {
        source: pair.entity1.text,
        target: pair.entity2.text,
        relationship: result.type || 'RELATED_TO',
        sourceType: pair.entity1.type,
        targetType: pair.entity2.type,
        confidence: result.strength / 10,
        strength: result.strength / 10,
        evidence: result.evidenceSpan,
        bidirectional: result.directionality === 'bidirectional',
        properties: {
          description: result.description,
          reasoning: result.reasoning
        }
      };
    } catch (error) {
      console.warn(`⚠️  Relationship scoring failed for ${pair.entity1.text} -> ${pair.entity2.text}:`, error);
      return null;
    }
  }

  private async performContextualConvolution(
    entities: ExtractedEntity[],
    relationships: ScoredRelationship[]
  ): Promise<void> {
    const adjacency = new Map<string, Array<{ entity: ExtractedEntity; relation: ScoredRelationship }>>();

    for (const rel of relationships) {
      const sourceEntity = entities.find(e => e.text === rel.source);
      const targetEntity = entities.find(e => e.text === rel.target);

      if (sourceEntity && targetEntity) {
        if (!adjacency.has(rel.source)) adjacency.set(rel.source, []);
        const sourceNeighbors = adjacency.get(rel.source);
        if (sourceNeighbors) {
          sourceNeighbors.push({ entity: targetEntity, relation: rel });
        }

        if (rel.bidirectional) {
          if (!adjacency.has(rel.target)) adjacency.set(rel.target, []);
          const targetNeighbors = adjacency.get(rel.target);
          if (targetNeighbors) {
            targetNeighbors.push({ entity: sourceEntity, relation: rel });
          }
        }
      }
    }

    let enhanced = 0;
    for (const entity of entities) {
      const neighbors = adjacency.get(entity.text) || [];

      if (neighbors.length === 0 || neighbors.length > 10) continue;

      try {
        // FIX: Use getClient()
        const response = await this.getClient().chat.completions.create({
          messages: [
            {
              role: 'system',
              content: `You are a knowledge graph expert. Enhance an entity's description by integrating neighbor information.

Generate a comprehensive description (150-200 words) including:
1. Concise definition
2. Detailed context and characteristics
3. Role within the knowledge subgraph
4. Key relationships

Keep it factual and focused.`
            },
            {
              role: 'user',
              content: `Entity: ${entity.text} (${entity.type})
Current properties: ${JSON.stringify(entity.properties)}
Context: ${(entity as any).rawContext?.substring(0, 300) || 'N/A'}

Neighbors and relationships:
${neighbors.slice(0, 5).map(n => `- ${n.relation.relationship} → ${n.entity.text} (${n.entity.type})`).join('\n')}`
            }
          ],
          model: 'llama-3.1-8b-instant',
          temperature: 0.4,
          max_tokens: 300
        });

        const enhancedDesc = response.choices[0]?.message?.content;
        if (enhancedDesc) {
          entity.properties = {
            ...entity.properties,
            enhancedDescription: enhancedDesc
          };
          enhanced++;
        }
      } catch (error) {
        console.warn(`Convolution failed for ${entity.text}`);
      }
    }

    console.log(`Enhanced ${enhanced} entity descriptions`);
  }

  // EXISTING METHOD - UNCHANGED
  async populateFromDocuments(documents: string[]): Promise<PopulationStats> {
    const startTime = Date.now();

    const aggregatedStats: PopulationStats = {
      totalEntities: 0,
      addedEntities: 0,
      skippedEntities: 0,
      totalRelationships: 0,
      addedRelationships: 0,
      skippedRelationships: 0,
      byType: {},
      byRelationType: {},
      processingTime: 0
    };

    for (const doc of documents) {
      const stats = await this.populateFromText(doc);

      aggregatedStats.totalEntities += stats.totalEntities;
      aggregatedStats.addedEntities += stats.addedEntities;
      aggregatedStats.skippedEntities += stats.skippedEntities;
      aggregatedStats.totalRelationships += stats.totalRelationships;
      aggregatedStats.addedRelationships += stats.addedRelationships;
      aggregatedStats.skippedRelationships += stats.skippedRelationships;

      for (const [type, count] of Object.entries(stats.byType)) {
        aggregatedStats.byType[type] = (aggregatedStats.byType[type] || 0) + count;
      }
      for (const [type, count] of Object.entries(stats.byRelationType)) {
        aggregatedStats.byRelationType[type] = (aggregatedStats.byRelationType[type] || 0) + count;
      }
    }

    aggregatedStats.processingTime = (Date.now() - startTime) / 1000;
    return aggregatedStats;
  }

  async populateFromDocumentsEnhanced(
    documents: string[],
    options?: EnhancedProcessingOptions
  ): Promise<PopulationStats> {
    const startTime = Date.now();

    const aggregatedStats: PopulationStats = {
      totalEntities: 0,
      addedEntities: 0,
      skippedEntities: 0,
      totalRelationships: 0,
      addedRelationships: 0,
      skippedRelationships: 0,
      byType: {},
      byRelationType: {},
      processingTime: 0
    };

    for (const doc of documents) {
      const stats = await this.populateFromTextEnhanced(doc, options);

      aggregatedStats.totalEntities += stats.totalEntities;
      aggregatedStats.addedEntities += stats.addedEntities;
      aggregatedStats.skippedEntities += stats.skippedEntities;
      aggregatedStats.totalRelationships += stats.totalRelationships;
      aggregatedStats.addedRelationships += stats.addedRelationships;
      aggregatedStats.skippedRelationships += stats.skippedRelationships;

      for (const [type, count] of Object.entries(stats.byType)) {
        aggregatedStats.byType[type] = (aggregatedStats.byType[type] || 0) + count;
      }
      for (const [type, count] of Object.entries(stats.byRelationType)) {
        aggregatedStats.byRelationType[type] = (aggregatedStats.byRelationType[type] || 0) + count;
      }
    }

    aggregatedStats.processingTime = (Date.now() - startTime) / 1000;
    return aggregatedStats;
  }

  private addEntityToKG(entity: ExtractedEntity): string | null {
    try {
      let props: Record<string, unknown>;

      if (entity.type === 'Fact') {
        props = {
          text: entity.text,
          ...entity.properties
        };
      } else {
        props = {
          name: entity.text,
          ...entity.properties
        };
      }

      const nodeId = this.kg.addEntity(entity.type, props);
      return nodeId;

    } catch (error: any) {
      if (error.message.includes('already exists')) {
        return this.findNodeIdByName(entity.text);
      }
      console.error(`   ❌ Failed: ${entity.text.substring(0, 50)} (${entity.type}) - ${error.message}`);
      return null;
    }
  }

  private addRelationshipToKG(rel: ExtractedRelationship): boolean {
    try {
      const sourceId = this.findNodeIdByName(rel.source);
      const targetId = this.findNodeIdByName(rel.target);

      if (!sourceId) {
        console.warn(`  Source entity not found: ${rel.source}`);
        return false;
      }

      if (!targetId) {
        console.warn(`  Target entity not found: ${rel.target}`);
        return false;
      }
      const snapshot = this.kg.toJSON();
      const existingEdge = snapshot.edges.find(edge =>
        edge.from === sourceId &&
        edge.to === targetId &&
        edge.label === rel.relationship
      );

      if (existingEdge) {
        console.log(`    ⏭  Relationship already exists: ${rel.source} --${rel.relationship}--> ${rel.target}`);
        return false;  // Already exists
      }
      const edgeId = this.kg.addRelationship(
        rel.relationship,
        sourceId,
        targetId,
        {
          confidence: rel.confidence || 0.8,
          sourceType: rel.sourceType,
          targetType: rel.targetType,
          ...rel.properties
        }
      );

      // Only log if edge was actually created
      if (edgeId) {
        console.log(`    ✅ ${rel.source} --[${rel.relationship}]--> ${rel.target}`);
        return true;
      } else {
        console.warn(`    ⚠️  Relationship not added: ${rel.source} --[${rel.relationship}]--> ${rel.target}`);
        return false;
      }

    } catch (error: any) {
      if (error.message.includes('already exists')) {
        return true; // Already exists is OK
      }
      console.error(`❌ Error adding relationship ${rel.source} --[${rel.relationship}]--> ${rel.target}: ${error.message}`);
      return false;
    }
  }


  private normalizeLookupName(name: string): string {
    // Remove leading articles and normalize punctuation/whitespace
    return this.normalizeEntityName(name).replace(/^(the|a|an)\s+/i, '').trim();
  }

  private findNodeIdByName(name: string): string | null {
    const normalizedLookup = this.normalizeLookupName(name);
    const cachedId = this.entityIdMap.get(normalizedLookup);
    if (cachedId) {
      return cachedId;
    }

    const snapshot = this.kg.toJSON();
    const normalizedName = normalizedLookup;

    for (const node of snapshot.nodes) {
      const nodeName = this.normalizeLookupName(String(node.props.name || node.props.text || ''));

      if (nodeName === normalizedName) {
        this.entityIdMap.set(normalizedLookup, node.id);
        return node.id;
      }
    }

    for (const node of snapshot.nodes) {
      const aliases = (node.props.aliases as string[]) || [];
      for (const alias of aliases) {
        if (this.normalizeLookupName(alias) === normalizedName) {
          this.entityIdMap.set(normalizedLookup, node.id);
          return node.id;
        }
      }
    }

    if (normalizedName.length > 5) {
      for (const node of snapshot.nodes) {
        const nodeName = this.normalizeLookupName(String(node.props.name || node.props.text || ''));

        if (nodeName.length < 5) continue;

        const longer = Math.max(nodeName.length, normalizedName.length);
        const shorter = Math.min(nodeName.length, normalizedName.length);
        const ratio = shorter / longer;

        // Stricter fuzzy: require substring containment plus reasonable length similarity
        if (ratio > 0.7 && (nodeName.includes(normalizedName) || normalizedName.includes(nodeName))) {
          this.entityIdMap.set(normalizedLookup, node.id);
          return node.id;
        }
      }
    }

    return null;
  }

  private normalizeEntityName(name: string): string {
    return String(name)
      .toLowerCase()
      .trim()
      .replace(/[^\w\s-]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  async validateGraph(skipLLM = false): Promise<ComprehensiveValidationResult> {
    const { SemanticValidator } = await import('./SemanticValidator.js');
    const validator = new SemanticValidator(process.env.GROQ_API_KEY!);
    const snapshot = this.kg.toJSON();
    return await validator.validateAll(snapshot, this.schema, { skipLLM });
  }

  createHybridRetriever(): HybridRetriever {
    const vectorStore = new MockVectorStore();
    const snapshot = this.kg.toJSON();

    for (const node of snapshot.nodes) {
      const text = `${node.props.name} ${JSON.stringify(node.props)}`;
      vectorStore.addDocument(node.id, text, { type: node.label });
    }

    return new HybridRetriever(this.kg.getEngine(), vectorStore);
  }

  getKGStats() {
    const snapshot = this.kg.toJSON();

    const nodesByLabel: Record<string, number> = {};
    for (const node of snapshot.nodes) {
      nodesByLabel[node.label] = (nodesByLabel[node.label] || 0) + 1;
    }

    const edgesByLabel: Record<string, number> = {};
    for (const edge of snapshot.edges) {
      edgesByLabel[edge.label] = (edgesByLabel[edge.label] || 0) + 1;
    }

    return {
      totalNodes: snapshot.nodes.length,
      totalEdges: snapshot.edges.length,
      nodesByLabel,
      edgesByLabel
    };
  }

  getNodesByLabel(label: string) {
    const snapshot = this.kg.toJSON();
    return snapshot.nodes.filter((node: Node) => node.label === label);
  }

  getEngine(): GraphEngine {
    return this.kg.getEngine();
  }

  clearCache() {
    this.entityIdMap.clear();
  }

  private cleanJsonResponse(content: string): string {
    let cleaned = content.trim();

    cleaned = cleaned.replace(/```json\s*/g, '');
    cleaned = cleaned.replace(/```\s*/g, '');

    cleaned = cleaned.trim();

    const jsonMatch = cleaned.match(/\[[\s\S]*\]/);
    if (jsonMatch) {
      cleaned = jsonMatch[0];
    }

    return cleaned.trim();
  }

  getCacheStats() {
    return {
      entityExtractor: this.entityExtractor.getCacheStats(),
      relationshipExtractor: this.relationshipExtractor.getCacheStats()
    };
  }

  private delay(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}