import { GraphEngine } from '../GraphEngine.js';
import type { Schema, EntityType, RelationType, TemporalProperties } from '../Schema.js';
import { SchemaValidator } from '../Schema.js';
import type { NodeId, EdgeId, GraphSnapshot } from '../types.js';
import { readFileSync } from 'fs';
import { join } from 'path';

export type SchemaMode = 'manual' | 'dynamic' | 'hybrid';

export interface SchemaConfig {
  mode: SchemaMode;
  manualSchema?: Schema;
  allowNewRelations?: boolean;
  allowNewProperties?: boolean;
}

export class GenericKG extends GraphEngine {
  private schema: Schema;
  private validator: SchemaValidator;
  private config: SchemaConfig;
  
  // Dynamic schema tracking
  private dynamicRelationTypes: Set<string> = new Set();
  private dynamicProperties: Set<string> = new Set();

  constructor(schema: Schema, config?: Partial<SchemaConfig>) {
    super();
    this.schema = schema;
    this.validator = new SchemaValidator(schema);
    
    // Default config
    this.config = {
      mode: config?.mode || 'manual',
      manualSchema: schema,
      allowNewRelations: config?.allowNewRelations ?? (config?.mode !== 'manual'),
      allowNewProperties: config?.allowNewProperties ?? (config?.mode !== 'manual')
    };
    
    console.log(`📋 Schema mode: ${this.config.mode}`);
  }

  /**
   * Register a new relation type discovered during extraction
   */
  addRelationTypeDynamically(relationType: string): void {
    if (this.config.mode === 'manual') {
      console.warn(`⚠️  Cannot add dynamic relation in manual mode: ${relationType}`);
      return;
    }
    
    if (!this.dynamicRelationTypes.has(relationType)) {
      this.dynamicRelationTypes.add(relationType);
      
      // Add to schema for future validation
      const newRelation: RelationType = {
        name: relationType,
        fromTypes: ['Entity'], // Generic - accept any entity
        toTypes: ['Entity'],
        bidirectional: false
      };
      
      this.schema.relationTypes.push(newRelation);
      console.log(`✅ Registered dynamic relation: ${relationType}`);
    }
  }

  /**
   * Register a new property discovered during extraction
   */
  addPropertyDynamically(propertyName: string): void {
    if (this.config.mode === 'manual') return;
    
    if (!this.dynamicProperties.has(propertyName)) {
      this.dynamicProperties.add(propertyName);
      
      // Add to Entity optional props
      const entityType = this.schema.entityTypes.find(et => et.name === 'Entity');
      if (entityType) {
        entityType.optionalProps = entityType.optionalProps || [];
        if (!entityType.optionalProps.includes(propertyName)) {
          entityType.optionalProps.push(propertyName);
        }
      }
    }
  }

  addEntity(type: string, props: Record<string, unknown>): NodeId {
    // Validate entity type
    if (!this.validator.isValidEntityType(type)) {
      const allowedTypes = this.schema.entityTypes.map(et => et.name).join(', ');
      throw new Error(
        `Invalid entity type: ${type}. Allowed types: ${allowedTypes}`
      );
    }

    // Register new properties in dynamic mode
    if (this.config.allowNewProperties) {
      for (const propName of Object.keys(props)) {
        this.addPropertyDynamically(propName);
      }
    }

    // Check required props
    const entityTypeDef = this.schema.entityTypes.find(et => et.name === type);
    if (entityTypeDef?.requiredProps) {
      for (const requiredProp of entityTypeDef.requiredProps) {
        if (!(requiredProp in props)) {
          throw new Error(
            `Missing required property '${requiredProp}' for entity type ${type}`
          );
        }
      }
    }

    return this.createNode({
      label: type,
      props
    });
  }

  addRelationship(
  relationType: string,
  fromId: NodeId,
  toId: NodeId,
  props: Record<string, unknown> = {}
): EdgeId {
  // Try to get nodes by ID first
  let fromNode = this.getNode(fromId);
  let toNode = this.getNode(toId);

  // If not found by ID, try fuzzy name matching
  if (!fromNode) {
    const fuzzyMatch = this.findNodeByName(String(fromId));
    if (fuzzyMatch) {
      fromId = fuzzyMatch.id;
      fromNode = this.getNode(fromId);
    } else {
      console.warn(`⚠️  Source entity not found: ${fromId}`);
      return '' as EdgeId; // Return empty instead of throwing
    }
  }

  if (!toNode) {
    const fuzzyMatch = this.findNodeByName(String(toId));
    if (fuzzyMatch) {
      toId = fuzzyMatch.id;
      toNode = this.getNode(toId);
    } else {
      console.warn(`⚠️  Target entity not found: ${toId}`);
      return '' as EdgeId; // Return empty instead of throwing
    }
  }

  // In dynamic/hybrid mode, register new relation types
  if (this.config.allowNewRelations) {
    this.addRelationTypeDynamically(relationType);
  }

  // Validate relationship
  const validation = this.validator.isValidRelation(
    relationType,
    fromNode!.label,
    toNode!.label
  );

  if (!validation.valid) {
    // In manual mode, strict validation
    if (this.config.mode === 'manual') {
      console.warn(`⚠️  ${validation.errors.join('; ')}`);
      return '' as EdgeId; // Warn but don't throw
    }
    // In dynamic/hybrid mode, just log warning
    console.warn(`⚠️  ${validation.errors.join('; ')}`);
  }

  return this.createEdge({
    label: relationType,
    from: fromId,
    to: toId,
    props
  });
}


  getEntitiesByType(type: string): Array<{ id: NodeId; props: Record<string, unknown> }> {
    const snapshot = this.toJSON();
    return snapshot.nodes
      .filter(node => node.label === type)
      .map(node => ({ id: node.id, props: node.props }));
  }

  getRelationshipsByType(type: string): Array<{
    id: EdgeId;
    from: NodeId;
    to: NodeId;
    props: Record<string, unknown>;
  }> {
    const snapshot = this.toJSON();
    return snapshot.edges
      .filter(edge => edge.label === type)
      .map(edge => ({
        id: edge.id,
        from: edge.from,
        to: edge.to,
        props: edge.props
      }));
  }

  getSchema(): Schema {
    return this.schema;
  }

  getAllowedEntityTypes(): string[] {
    return this.schema.entityTypes.map(et => et.name);
  }

  getAllowedRelationshipTypes(): string[] {
    return this.schema.relationTypes.map(rt => rt.name);
  }
  
  /**
   * Get all discovered dynamic relation types
   */
  getDynamicRelationTypes(): string[] {
    return Array.from(this.dynamicRelationTypes);
  }
  
  /**
   * Get all discovered dynamic properties
   */
  getDynamicProperties(): string[] {
    return Array.from(this.dynamicProperties);
  }
  /**
 * Find node by name with fuzzy matching to handle slight variations
 */
findNodeByName(name: string): { id: NodeId; label: string; props: Record<string, unknown> } | undefined {
  const normalized = this.normalizeEntityName(name);
  const snapshot = this.toJSON();
  
  // Try exact match first
  let match = snapshot.nodes.find(n => 
    this.normalizeEntityName(String(n.props.name || '')) === normalized
  );
  
  if (match) return match;
  
  // Try fuzzy match - check if names are similar
  match = snapshot.nodes.find(n => {
    const nodeName = this.normalizeEntityName(String(n.props.name || ''));
    
    // Check if one contains the other (handles "Peter Schmeichel" vs "Schmeichel")
    if (nodeName.includes(normalized) || normalized.includes(nodeName)) {
      return true;
    }
    
    // Check aliases if they exist
    if (Array.isArray(n.props.aliases)) {
      return (n.props.aliases as string[]).some(alias => 
        this.normalizeEntityName(alias) === normalized ||
        this.normalizeEntityName(alias).includes(normalized) ||
        normalized.includes(this.normalizeEntityName(alias))
      );
    }
    
    return false;
  });
  
  return match;
}

/**
 * Normalize entity name for matching
 */
private normalizeEntityName(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, ' ')  // Replace special chars with space
    .replace(/\s+/g, ' ')        // Collapse multiple spaces
    .trim();
}

  validateStructure(): { valid: boolean; errors: string[]; warnings: string[] } {
    const errors: string[] = [];
    const warnings: string[] = [];
    const snapshot = this.toJSON();

    for (const node of snapshot.nodes) {
      if (!this.validator.isValidEntityType(node.label)) {
        errors.push(`Invalid entity type: ${node.label} (node ${node.id})`);
      }
    }

    for (const edge of snapshot.edges) {
      const fromNode = snapshot.nodes.find(n => n.id === edge.from);
      const toNode = snapshot.nodes.find(n => n.id === edge.to);

      if (!fromNode || !toNode) {
        errors.push(`Edge ${edge.id} references non-existent node`);
        continue;
      }

      const validation = this.validator.isValidRelation(
        edge.label,
        fromNode.label,
        toNode.label
      );

      if (!validation.valid && this.config.mode === 'manual') {
        errors.push(...validation.errors);
      }
      warnings.push(...validation.warnings);
    }

    return { valid: errors.length === 0, errors, warnings };
  }

  getStats(): {
    totalNodes: number;
    totalEdges: number;
    nodesByType: Record<string, number>;
    edgesByType: Record<string, number>;
    dynamicRelations?: number;
    dynamicProperties?: number;
  } {
    const snapshot = this.toJSON();

    const nodesByType: Record<string, number> = {};
    for (const node of snapshot.nodes) {
      nodesByType[node.label] = (nodesByType[node.label] || 0) + 1;
    }

    const edgesByType: Record<string, number> = {};
    for (const edge of snapshot.edges) {
      edgesByType[edge.label] = (edgesByType[edge.label] || 0) + 1;
    }

    return {
      totalNodes: snapshot.nodes.length,
      totalEdges: snapshot.edges.length,
      nodesByType,
      edgesByType,
      dynamicRelations: this.dynamicRelationTypes.size,
      dynamicProperties: this.dynamicProperties.size
    };
  }

  clear(): void {
    super.clear();
    this.dynamicRelationTypes.clear();
    this.dynamicProperties.clear();
    console.log('Graph cleared');
  }

  getEngine(): GraphEngine {
    return this;
  }

  getAllNodes(): Array<{ id: NodeId; label: string; props: Record<string, unknown> }> {
    const snapshot = this.toJSON();
    return snapshot.nodes;
  }

  getAllEdges(): Array<{ id: EdgeId; label: string; from: NodeId; to: NodeId; props: Record<string, unknown> }> {
    const snapshot = this.toJSON();
    return snapshot.edges;
  }

  addTemporalEntity(
    type: string,
    props: Record<string, unknown>,
    temporal: TemporalProperties
  ): NodeId {
    const allProps = { ...props, ...temporal };
    
    const validation = this.validator.validateTemporalProperties(allProps, type);
    if (!validation.valid) {
      throw new Error(`Temporal validation failed: ${validation.errors.join('; ')}`);
    }
    
    return this.addEntity(type, allProps);
  }

  addTemporalRelationship(
    relationType: string,
    fromId: NodeId,
    toId: NodeId,
    props: Record<string, unknown>,
    temporal: TemporalProperties
  ): EdgeId {
    const allProps = { ...props, ...temporal };
    
    const validation = this.validator.validateTemporalProperties(allProps, relationType);
    if (!validation.valid) {
      throw new Error(`Temporal validation failed: ${validation.errors.join('; ')}`);
    }
    
    return this.addRelationship(relationType, fromId, toId, allProps);
  }

  getEntitiesAtTime(timestamp: number): Array<{ id: NodeId; label: string; props: Record<string, unknown> }> {
    const snapshot = this.toJSON();
    return snapshot.nodes.filter(node => {
      const props = node.props;
      
      if (!('timestamp' in props) && !('startDate' in props)) {
        return true;
      }
      
      if ('timestamp' in props) {
        return (props.timestamp as number) <= timestamp;
      }
      
      if ('startDate' in props) {
        const start = new Date(props.startDate as string).getTime();
        const end = 'endDate' in props 
          ? new Date(props.endDate as string).getTime()
          : Date.now();
        
        return timestamp >= start && timestamp <= end;
      }
      
      return false;
    });
  }

  getEventsBefore(timestamp: number, entityType?: string): Array<{ id: NodeId; label: string; props: Record<string, unknown> }> {
    const snapshot = this.toJSON();
    return snapshot.nodes
      .filter(node => {
        if (entityType && node.label !== entityType) return false;
        
        const props = node.props;
        
        if ('timestamp' in props) {
          return (props.timestamp as number) < timestamp;
        }
        
        if ('startDate' in props) {
          const start = new Date(props.startDate as string).getTime();
          return start < timestamp;
        }
        
        return false;
      })
      .sort((a, b) => {
        const timeA = 'timestamp' in a.props 
          ? (a.props.timestamp as number)
          : new Date(a.props.startDate as string).getTime();
        const timeB = 'timestamp' in b.props
          ? (b.props.timestamp as number)
          : new Date(b.props.startDate as string).getTime();
        return timeB - timeA;
      });
  }

  getEventsAfter(timestamp: number, entityType?: string): Array<{ id: NodeId; label: string; props: Record<string, unknown> }> {
    const snapshot = this.toJSON();
    return snapshot.nodes
      .filter(node => {
        if (entityType && node.label !== entityType) return false;
        
        const props = node.props;
        
        if ('timestamp' in props) {
          return (props.timestamp as number) > timestamp;
        }
        
        if ('startDate' in props) {
          const start = new Date(props.startDate as string).getTime();
          return start > timestamp;
        }
        
        return false;
      })
      .sort((a, b) => {
        const timeA = 'timestamp' in a.props
          ? (a.props.timestamp as number)
          : new Date(a.props.startDate as string).getTime();
        const timeB = 'timestamp' in b.props
          ? (b.props.timestamp as number)
          : new Date(b.props.startDate as string).getTime();
        return timeA - timeB;
      });
  }

  getTimeline(
    startTime: number,
    endTime: number,
    entityType?: string
  ): Array<{ id: NodeId; label: string; props: Record<string, unknown>; timestamp: number }> {
    const snapshot = this.toJSON();
    return snapshot.nodes
      .filter(node => {
        if (entityType && node.label !== entityType) return false;
        
        const props = node.props;
        let nodeTime: number;
        
        if ('timestamp' in props) {
          nodeTime = props.timestamp as number;
        } else if ('startDate' in props) {
          nodeTime = new Date(props.startDate as string).getTime();
        } else {
          return false;
        }
        
        return nodeTime >= startTime && nodeTime <= endTime;
      })
      .map(node => ({
        ...node,
        timestamp: 'timestamp' in node.props
          ? (node.props.timestamp as number)
          : new Date(node.props.startDate as string).getTime()
      }))
      .sort((a, b) => a.timestamp - b.timestamp);
  }

  findCausalSequence(
    eventAId: NodeId,
    eventBId: NodeId
  ): { isCausal: boolean; timeDiff?: number } {
    const nodeA = this.getNode(eventAId);
    const nodeB = this.getNode(eventBId);
    
    if (!nodeA || !nodeB) {
      return { isCausal: false };
    }
    
    const timeA = 'timestamp' in nodeA.props
      ? (nodeA.props.timestamp as number)
      : ('startDate' in nodeA.props ? new Date(nodeA.props.startDate as string).getTime() : null);
      
    const timeB = 'timestamp' in nodeB.props
      ? (nodeB.props.timestamp as number)
      : ('startDate' in nodeB.props ? new Date(nodeB.props.startDate as string).getTime() : null);
    
    if (timeA === null || timeB === null) {
      return { isCausal: false };
    }
    
    return {
      isCausal: timeA < timeB,
      timeDiff: timeB - timeA
    };
  }
}

export function loadSchema(schemaNameOrPath: string): Schema {
  let schemaPath: string;

  if (!schemaNameOrPath.includes('/') && !schemaNameOrPath.includes('\\')) {
    schemaPath = join(process.cwd(), 'src', 'schemas', `${schemaNameOrPath}-schema.json`);
  } else {
    schemaPath = schemaNameOrPath;
  }

  try {
    const schemaJSON = readFileSync(schemaPath, 'utf-8');
    return JSON.parse(schemaJSON) as Schema;
  } catch (error) {
    throw new Error(`Failed to load schema from ${schemaPath}: ${error}`);
  }
}

export function createKG(schemaName: string, mode: SchemaMode = 'manual'): GenericKG {
  const schema = loadSchema(schemaName);
  return new GenericKG(schema, { mode });
}
