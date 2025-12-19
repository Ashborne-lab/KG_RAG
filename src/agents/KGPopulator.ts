import { EntityExtractor, type ExtractedEntity } from './EntityExtractor.js';
import { RelationshipExtractor, type ExtractedRelationship } from './RelationshipExtractor.js';
import { MedicalKG } from '../wrappers/medical/MedicalKG.js';
import type { Node } from '../types.js';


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
  private kg: MedicalKG;
  private entityIdMap: Map<string, string>;  // Map entity text to node ID

  constructor(apiKey: string, kg: MedicalKG) {
    this.entityExtractor = new EntityExtractor(apiKey);
    this.relationshipExtractor = new RelationshipExtractor(apiKey);
    this.kg = kg;
    this.entityIdMap = new Map();
  }

 
  async populateFromText(text: string): Promise<PopulationStats> {
    const startTime = Date.now();

    //  Extract entities
    console.log(' Extracting entities...');
    const entities = await this.entityExtractor.extract(text, 'medical');

    //  Extract relationships
    console.log(' Extracting relationships...');
    const relationships = await this.relationshipExtractor.extract(text, 'medical');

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

    //  Add entities (nodes)
    console.log(' Adding entities to KG...');
    for (const entity of entities) {
      const nodeId = this.addEntityToKG(entity);
      
      if (nodeId) {
        stats.addedEntities++;
        stats.byType[entity.type] = (stats.byType[entity.type] || 0) + 1;
        
        // Map entity text to node ID for relationship linking
        this.entityIdMap.set(entity.text.toLowerCase(), nodeId);
      } else {
        stats.skippedEntities++;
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

  
   //Populate KG from multiple documents
   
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

      // Merge stats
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
      let nodeId: string | null = null;

      switch (entity.type) {
        case 'Gene':
          nodeId = this.kg.addGene({
            name: entity.text,
            chromosome: String(entity.properties?.chromosome || 'unknown'),
            function: String(entity.properties?.function || 'unknown')
          });
          break;

        case 'Protein':
          nodeId = this.kg.addProtein({
            name: entity.text,
            function: String(entity.properties?.function || 'unknown')
          });
          break;

        case 'Disease':
          nodeId = this.kg.addDisease({
            name: entity.text,
            type: 'disease',
            symptoms: entity.properties?.symptoms ? [String(entity.properties.symptoms)] : [],
            prevalence: String(entity.properties?.prevalence || 'unknown')
          });
          break;

        case 'Drug':
          nodeId = this.kg.addDrug({
            name: entity.text,
            type: String(entity.properties?.type || 'unknown'),
            dosage: String(entity.properties?.dosage || 'unknown'),
            sideEffects: entity.properties?.sideEffects ? [String(entity.properties.sideEffects)] : [],
            fdaApproved: false
          });
          break;

        case 'Symptom':
          nodeId = this.kg.addDisease({
            name: entity.text,
            type: 'Symptom',
            symptoms: [],
            prevalence: 'unknown'
          });
          break;

        case 'Treatment':
          nodeId = this.kg.addDrug({
            name: entity.text,
            type: 'Treatment',
            dosage: String(entity.properties?.dosage || 'standard'),
            sideEffects: [],
            fdaApproved: true
          });
          break;

        case 'Anatomy':
        case 'Biomarker':
          return null;

        default:
          console.warn(`Unknown entity type: ${entity.type}`);
          return null;
      }

      return nodeId;

    } catch (error: any) {
      if (error.message.includes('already exists')) {
        // Entity exists - find its ID
        return this.findNodeIdByName(entity.text);
      }
      console.error(`Error adding entity ${entity.text}:`, error.message);
      return null;
    }
  }


  private addRelationshipToKG(rel: ExtractedRelationship): boolean {
    try {
      // Find source and target node IDs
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

      // Create edge
      this.kg.getEngine().createEdge({
        from: sourceId,
        to: targetId,
        label: rel.relationship,
        props: {
          confidence: rel.confidence || 0.8,
          sourceType: rel.sourceType,
          targetType: rel.targetType,
          ...rel.properties
        }
      });

      console.log(`    ${rel.source} --[${rel.relationship}]--> ${rel.target}`);
      return true;

    } catch (error: any) {
      if (error.message.includes('already exists')) {
        return true;  // Edge exists, that's fine
      }
      console.error(`Error adding relationship ${rel.source} -> ${rel.target}:`, error.message);
      return false;
    }
  }

  
  private findNodeIdByName(name: string): string | null {
    // Check cache first
    const cachedId = this.entityIdMap.get(name.toLowerCase());
    if (cachedId) {
      return cachedId;
    }

    // Search in graph
    const snapshot = this.kg.getEngine().toJSON();
    const normalizedName = name.toLowerCase().trim();

    for (const node of snapshot.nodes) {
      const nodeName = String(node.props.name || '').toLowerCase().trim();
      
      if (nodeName === normalizedName || nodeName.includes(normalizedName) || normalizedName.includes(nodeName)) {
        this.entityIdMap.set(normalizedName, node.id);
        return node.id;
      }
    }

    return null;
  }

  /**
   * Get current KG stats using toJSON()
   */
  getKGStats() {
    const snapshot = this.kg.getEngine().toJSON();
    
  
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
      nodesByLabel: nodesByLabel,
      edgesByLabel: edgesByLabel,
      genes: nodesByLabel['Gene'] || 0,
      proteins: nodesByLabel['Protein'] || 0,
      diseases: nodesByLabel['Disease'] || 0,
      drugs: nodesByLabel['Drug'] || 0
    };
  }

  
  getNodesByLabel(label: string) {
    const snapshot = this.kg.getEngine().toJSON();
    return snapshot.nodes.filter((node: Node) => node.label === label);
  }

  
  clearCache() {
    this.entityIdMap.clear();
  }
}
