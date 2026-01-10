// Schema definition for Domain Agnostic KG with TEMPORAL SUPPORT


// A schema defines: 1. What entity types exist
//                   2. What relationship types are valid
//                   3. Temporal properties (NEW!)


export interface EntityType {
  name: string;
  requiredProps?: string[];
  optionalProps?: string[];
  
  supportsTemporal?: boolean; 
}


export interface RelationType {
  name: string;
  fromTypes: string[];
  toTypes: string[];
  bidirectional?: boolean;
 
  supportsTemporal?: boolean;
}
export interface ExtractionExample{
  text:string;
  output:any[];
}

export interface Schema {
  domain: string;
  version: string;
  description: string;
  entityTypes: EntityType[];
  relationTypes: RelationType[];
  validationRules?: string;
 extractionExamples?: ExtractionExample[];
  temporalConfig?: {
    enabled: boolean;
    timeFormat?: 'timestamp' | 'date' | 'datetime'; // Unix timestamp, YYYY-MM-DD, or ISO datetime
    allowFuture?: boolean;
  };
}



export interface ValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}



export interface TemporalProperties {
  timestamp?: number; // Unix timestamp (milliseconds since epoch)
  startDate?: string; // ISO date string or YYYY-MM-DD
  endDate?: string; 
  duration?: number; // Duration in milliseconds
}


export class SchemaValidator {
  private schema: Schema;
  
  constructor(schema: Schema) {
    this.schema = schema;
  }


  isValidEntityType(entityType: string): boolean {
    return this.schema.entityTypes.some(et => et.name === entityType);
  }


  isValidRelation(
    relationType: string,
    fromEntityType: string,
    toEntityType: string
  ): ValidationResult {
    const relation = this.schema.relationTypes.find(rt => rt.name === relationType);
    
    if (!relation) {
      return {
        valid: false,
        errors: [`Unknown relation type: ${relationType}`],
        warnings: []
      };
    }
    
    const fromValid = relation.fromTypes.includes(fromEntityType);
    const toValid = relation.toTypes.includes(toEntityType);


    if (!fromValid || !toValid) {
      return {
        valid: false,
        errors: [
          `Invalid relation: ${fromEntityType} --[${relationType}]--> ${toEntityType}. ` +
          `Expected: [${relation.fromTypes.join('|')}] --[${relationType}]--> [${relation.toTypes.join('|')}]`
        ],
        warnings: []
      };
    }


    return { valid: true, errors: [], warnings: [] };
  }


 
  validateTemporalProperties(
    props: Record<string, unknown>,
    entityOrRelationType: string
  ): ValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];


    if (!this.schema.temporalConfig?.enabled) {
      return { valid: true, errors, warnings };
    }


   
    if ('timestamp' in props) {
      const timestamp = props.timestamp as number;
      if (typeof timestamp !== 'number' || timestamp < 0) {
        errors.push(`Invalid timestamp: ${timestamp}`);
      }
      
      
      if (!this.schema.temporalConfig?.allowFuture && timestamp > Date.now()) {
        warnings.push(`Future timestamp detected: ${new Date(timestamp).toISOString()}`);
      }
    }


    
    if ('startDate' in props && 'endDate' in props) {
      const start = new Date(props.startDate as string);
      const end = new Date(props.endDate as string);
      
      if (start > end) {
        errors.push(`Start date ${props.startDate} is after end date ${props.endDate}`);
      }
    }


    return { 
      valid: errors.length === 0, 
      errors, 
      warnings 
    };
  }


  getAllowedRelations(entityType: string): RelationType[] {
    return this.schema.relationTypes.filter(
      rt => rt.fromTypes.includes(entityType) || rt.toTypes.includes(entityType)
    );
  }


  getSchema(): Schema {
    return this.schema;
  }
}
