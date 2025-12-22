import { GraphEngine } from '../GraphEngine.js';
import type { Schema, EntityType, RelationType ,TemporalProperties} from '../Schema.js';
import { SchemaValidator } from '../Schema.js';
import type { NodeId, EdgeId, GraphSnapshot } from '../types.js';
import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * GenericKG - Domain-Agnostic Knowledge Graph Wrapper
 * 
 * This is the CORE of domain-agnosticism!
 * Works with ANY schema (medical, story, legal, BC5CDR, etc.)
 * 
 * Usage:
 *   const schema = loadSchema('medical-schema.json');
 *   const kg = new GenericKG(schema);
 *   kg.addEntity('Gene', { name: 'BRCA1' });
 */
export class GenericKG extends GraphEngine {
  private schema: Schema;
  private validator: SchemaValidator;

  constructor(schema: Schema) {
    super();
    this.schema = schema;
    this.validator = new SchemaValidator(schema);
  }

 
  addEntity(type: string, props: Record<string, unknown>): NodeId {
    // Validate entity type against schema
    if (!this.validator.isValidEntityType(type)) {
      const allowedTypes = this.schema.entityTypes.map(et => et.name).join(', ');
      throw new Error(
        `Invalid entity type: ${type}. Allowed types: ${allowedTypes}`
      );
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

    // Create node using GraphEngine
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
    // Get nodes to check their types
    const fromNode = this.getNode(fromId);
    const toNode = this.getNode(toId);

    if (!fromNode || !toNode) {
      throw new Error('Source or target node does not exist');
    }

    // Validate relationship against schema
    const validation = this.validator.isValidRelation(
      relationType,
      fromNode.label,
      toNode.label
    );

    if (!validation.valid) {
      throw new Error(validation.errors.join('; '));
    }

    // Create edge using GraphEngine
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

  
  validateStructure(): { valid: boolean; errors: string[]; warnings: string[] } {
    const errors: string[] = [];
    const warnings: string[] = [];
    const snapshot = this.toJSON();

    // Check all nodes have valid types
    for (const node of snapshot.nodes) {
      if (!this.validator.isValidEntityType(node.label)) {
        errors.push(`Invalid entity type: ${node.label} (node ${node.id})`);
      }
    }

    // Check all edges have valid types and endpoints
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

      if (!validation.valid) {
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
      edgesByType
    };
  }
  clear(): void {
    super.clear();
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
  // Merge temporal properties with entity properties
  const allProps = { ...props, ...temporal };
  
  // Validate temporal properties
  const validation = this.validator.validateTemporalProperties(allProps, type);
  if (!validation.valid) {
    throw new Error(`Temporal validation failed: ${validation.errors.join('; ')}`);
  }
  
  return this.addEntity(type, allProps);
}

/**
 * Add relationship with temporal information
 */
addTemporalRelationship(
  relationType: string,
  fromId: NodeId,
  toId: NodeId,
  props: Record<string, unknown>,
  temporal: TemporalProperties
): EdgeId {
  // Merge temporal properties
  const allProps = { ...props, ...temporal };
  
  // Validate temporal properties
  const validation = this.validator.validateTemporalProperties(allProps, relationType);
  if (!validation.valid) {
    throw new Error(`Temporal validation failed: ${validation.errors.join('; ')}`);
  }
  
  return this.addRelationship(relationType, fromId, toId, allProps);
}

/**
 * Get entities that existed at a specific timestamp
 */
getEntitiesAtTime(timestamp: number): Array<{ id: NodeId; label: string; props: Record<string, unknown> }> {
  const snapshot = this.toJSON();
  return snapshot.nodes.filter(node => {
    const props = node.props;
    
    // If no temporal info, assume entity exists at all times
    if (!('timestamp' in props) && !('startDate' in props)) {
      return true;
    }
    
    // Check timestamp
    if ('timestamp' in props) {
      return (props.timestamp as number) <= timestamp;
    }
    
    // Check date range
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

/**
 * Get events that happened BEFORE a timestamp
 */
getEventsBefore(timestamp: number, entityType?: string): Array<{ id: NodeId; label: string; props: Record<string, unknown> }> {
  const snapshot = this.toJSON();
  return snapshot.nodes
    .filter(node => {
      // Filter by type if specified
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
      // Sort by timestamp (most recent first)
      const timeA = 'timestamp' in a.props 
        ? (a.props.timestamp as number)
        : new Date(a.props.startDate as string).getTime();
      const timeB = 'timestamp' in b.props
        ? (b.props.timestamp as number)
        : new Date(b.props.startDate as string).getTime();
      return timeB - timeA;
    });
}

/**
 * Get events that happened AFTER a timestamp
 */
getEventsAfter(timestamp: number, entityType?: string): Array<{ id: NodeId; label: string; props: Record<string, unknown> }> {
  const snapshot = this.toJSON();
  return snapshot.nodes
    .filter(node => {
      // Filter by type if specified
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
      // Sort by timestamp (earliest first)
      const timeA = 'timestamp' in a.props
        ? (a.props.timestamp as number)
        : new Date(a.props.startDate as string).getTime();
      const timeB = 'timestamp' in b.props
        ? (b.props.timestamp as number)
        : new Date(b.props.startDate as string).getTime();
      return timeA - timeB;
    });
}

/**
 * Get timeline of events in date range
 */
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

/**
 * Find causal relationships (A happened before B)
 */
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

  // If it's just a name (e.g., 'medical'), construct path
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


export function createKG(schemaName: string): GenericKG {
  const schema = loadSchema(schemaName);
  return new GenericKG(schema);
}
