// Schema definition for Domain Agnostic KG

// A schema defines :1.what entity type exist
//                  :2.What relatioship types are valid

export interface EntityType{
    name:string,
    requiredProps?:string[],
    optionalProps?:string[]
};

export interface RelationType{
    name:string,
    fromTypes:string[],
    toTypes:string[],
    bidirectional?:boolean
};

export interface Schema{
    domain:string,
    version:string,
    description:string,
    entityTypes:EntityType[],
    relationTypes:RelationType[],

    validationRules?:string
};

export interface ValidationResult{
    valid:boolean,
    errors:string[],
    warnings:string[]
};

export class SchemaValidator{
    private schema:Schema;
    constructor(schema:Schema){
        this.schema=schema;
    }

    isValidEntityType(entityType:string):boolean{
        return this.schema.entityTypes.some(et=>et.name === entityType);
    }

    isValidRelation(
        relationType:string,
        fromEntityType:string,
        toEntityType:string,

    ):ValidationResult{
        const relation=this.schema.relationTypes.find(rt =>rt.name === relationType);
        if(!relation){
            return{
                valid:false,
                errors:[`unknown relation Types :${relationType}`],
                warnings:[]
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
    getAllowedRelations(entityType:string):RelationType[]{
        return this.schema.relationTypes.filter(
            rt=> rt.fromTypes.includes(entityType) || rt.toTypes.includes(entityType)
        );
    }

    getSchema():Schema{
        return this.schema;
    }
}