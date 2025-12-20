import { GraphEngine } from '../GraphEngine.js';
import type { Schema, EntityType, RelationType } from '../Schema.js';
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
   getEngine(): GraphEngine {
    return this;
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
