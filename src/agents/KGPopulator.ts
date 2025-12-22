import { EntityExtractor, type ExtractedEntity } from './EntityExtractor.js';
import { RelationshipExtractor, type ExtractedRelationship } from './RelationshipExtractor.js';
import { GenericKG } from '../wrappers/GenericKG.js';
import type { Schema } from '../Schema.js';
import type { Node } from '../types.js';
import { HybridRetriever } from './HybridRetriever.js';
import { MockVectorStore } from '../kg-rag/MockVectorStore.js';
import type { ComprehensiveValidationResult } from './SemanticValidator.js';
import type { GraphEngine } from '../GraphEngine.js';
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

export class KGPopulator {
  private entityExtractor: EntityExtractor;
  private relationshipExtractor: RelationshipExtractor;
  private kg: GenericKG;
  private schema: Schema;
  private entityIdMap: Map<string, string>;

  constructor(apiKey: string, kg: GenericKG, schema: Schema) {
    this.kg = kg;
    this.schema = schema;
    this.entityExtractor = new EntityExtractor(apiKey, schema);
    this.relationshipExtractor = new RelationshipExtractor(apiKey);
  
    this.entityIdMap = new Map();
  }

  async populateFromText(text: string): Promise<PopulationStats> {
    const startTime = Date.now();
    const MAX_CHARS = 3000;
    let processedText = text;
  
  if (text.length > MAX_CHARS) {
    console.log(`  Context too long (${text.length} chars), truncating to ${MAX_CHARS}...`);
    processedText = text.substring(0, MAX_CHARS);
  }
    console.log(' Extracting entities...');
    const entities = await this.entityExtractor.extract(text);

    console.log(' Extracting relationships...');
    const relationships = await this.relationshipExtractor.extract(text, this.schema.domain);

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

   console.log(' Adding entities to KG...');
for (const entity of entities) {
  const nodeId = this.addEntityToKG(entity);
  
  if (nodeId) {
    stats.addedEntities++;
    stats.byType[entity.type] = (stats.byType[entity.type] || 0) + 1;
    this.entityIdMap.set(entity.text.toLowerCase(), nodeId);
    console.log(`   Added: ${entity.text} (${entity.type})`); 
  } else {
    stats.skippedEntities++;
    console.log(`   Skipped: ${entity.text} (${entity.type})`); 
  }
}


    console.log(' Adding relationships to KG...');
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

private addEntityToKG(entity: ExtractedEntity): string | null {
  try {
    // Different property mapping for Fact vs Entity
    let props: Record<string, unknown>;
    
    if (entity.type === 'Fact') {
      props = {
        text: entity.text,  // Facts use "text" property
        ...entity.properties
      };
    } else {
      props = {
        name: entity.text,  // Entities use "name" property
        ...entity.properties
      };
    }
    
    const nodeId = this.kg.addEntity(entity.type, props);
    console.log(`  ✅ Added: ${entity.text.substring(0, 50)} (${entity.type})`);
    return nodeId;

  } catch (error: any) {
    if (error.message.includes('already exists')) {
      return this.findNodeIdByName(entity.text);
    }
    console.error(`   Failed: ${entity.text.substring(0, 50)} (${entity.type}) - ${error.message}`);
    return null;
  }
}


  private addRelationshipToKG(rel: ExtractedRelationship): boolean {
    try {
      const sourceId = this.findNodeIdByName(rel.source);
      const targetId = this.findNodeIdByName(rel.target);

      if (!sourceId) {
        console.warn(`Source entity not found: ${rel.source}`);
        return false;
      }

      if (!targetId) {
        console.warn(`Target entity not found: ${rel.target}`);
        return false;
      }

      this.kg.addRelationship(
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

      console.log(`    ${rel.source} --[${rel.relationship}]--> ${rel.target}`);
      return true;

    } catch (error: any) {
      if (error.message.includes('already exists')) {
        return true;
      }
      console.error(`Error adding relationship ${rel.source} -> ${rel.target}:`, error.message);
      return false;
    }
  }

 private findNodeIdByName(name: string): string | null {
  const cachedId = this.entityIdMap.get(name.toLowerCase());
  if (cachedId) {
    return cachedId;
  }

  const snapshot = this.kg.toJSON();
  const normalizedName = name.toLowerCase().trim();

  for (const node of snapshot.nodes) {
    
    const nodeName = String(node.props.name || node.props.text || '').toLowerCase().trim();
    
    if (nodeName === normalizedName || nodeName.includes(normalizedName) || normalizedName.includes(nodeName)) {
      this.entityIdMap.set(normalizedName, node.id);
      return node.id;
    }
  }

  return null;
}

  async validateGraph(skipLLM=false):Promise<ComprehensiveValidationResult>{
    const {SemanticValidator}=await
    import('./SemanticValidator.js');

    const validator=new SemanticValidator(process.env.GROQ_API_KEY!);
    const snapshot=this.kg.toJSON();
    return await validator.validateAll(snapshot,this.schema,{skipLLM});

  }

  createHybridRetriever():HybridRetriever{
    
    const vectorStore = new MockVectorStore;
    const snapshot=this.kg.toJSON();
    for(const node of snapshot.nodes){
      const text=`${node.props.name} ${JSON.stringify(node.props)}`;
      vectorStore.addDocument(node.id,text,{type:node.label});

    }

    return new HybridRetriever(this.kg.getEngine(),vectorStore);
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
  getEngine():GraphEngine{
 return this.kg.getEngine();
  }
   
  clearCache() {
    this.entityIdMap.clear();
  }
   getCacheStats() {
    return {
      entityExtractor: this.entityExtractor.getCacheStats(),
      relationshipExtractor: this.relationshipExtractor.getCacheStats()
    };
  }

}
