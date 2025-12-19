import Groq from "groq-sdk";
import type { DomainType } from "./EntityExtractor.js";
import { resolve } from "node:dns";

export interface ExtractedRelationship{
    source:string,
    sourceType:string,
    relationship:string,
    target:string,
    targetType:string,
    confidence?:number,
    properties?:Record<string,any>
};

export class RelationshipExtractor{
    private groq :Groq;
    private model: string = 'llama-3.1-8b-instant';

    constructor(apiKey:string){
        this.groq=new Groq({apiKey});
    };

    async extract (
        text:string,
        domain:DomainType='general'
    ): Promise<ExtractedRelationship[]>{
        const prompt  =this. buildPrompt(text,domain);

        try{
            const response = await this.groq.chat.completions.create({
                model:this.model,
                messages:[{
                    role:'system',
                    content:this.getSystemPrompt(domain)
                 },

                {
                    role:'user',
                    content:prompt
                }
                
             ],
             temperature:0.1,
             max_tokens:1500,
             response_format:{type:'json_object'}
            });

            const content =response.choices[0]?.message?.content;
            if(!content){
                throw new Error('No Response from LLM');
            }

            const parsed = JSON.parse(content);
            return this.validateAndClean(parsed.relationships || []);

        }catch(error:any){
            console.error('Relationship extraction error:', error.message);
            throw error;
        }
    }

    private buildPrompt(text:string,domain:DomainType):string{
        const relationshipTypes=this.getRelationshipTypes(domain);

            return `Extract all relationships between entities in the following text.

TEXT:
${text}

RELATIONSHIP TYPES TO EXTRACT:
${relationshipTypes.join(', ')}

INSTRUCTIONS:
1. Identify pairs of entities that have relationships
2. Extract the relationship type between them
3. Include source entity, relationship, and target entity
4. Provide entity types for both source and target
5. Estimate confidence (0.0-1.0) for each relationship
6. Only extract relationships explicitly stated or strongly implied

Return JSON in this EXACT format:
{
  "relationships": [
    {
      "source": "source entity name",
      "sourceType": "EntityType",
      "relationship": "relationship_type",
      "target": "target entity name",
      "targetType": "EntityType",
      "confidence": 0.95,
      "properties": {}
    }
  ]
}`;

    }

    private getSystemPrompt(domain:DomainType):string{
        const prompts: Record<DomainType,string>={
            medical: `You are a medical knowledge extraction expert specializing in relationship extraction. Extract relationships between biomedical entities with high precision. Focus on causal relationships, treatment relationships, genetic associations, and molecular interactions.`,

      legal: `You are a legal document analysis expert specializing in relationship extraction. Extract relationships between legal entities including citations, references, dependencies, and associations.`,

      financial: `You are a financial analysis expert specializing in relationship extraction. Extract relationships between financial entities including ownership, investment, partnerships, and market relationships.`,

      general: `You are a general-purpose relationship extraction expert. Extract relationships between entities including associations, hierarchies, temporal relationships, and causal links.`
        }
        return prompts[domain];
    }

    private getRelationshipTypes(domain:DomainType):string[]{
        const types :Record<DomainType,string[]> ={
                  medical: [
           'causes',           // Gene causes Disease
           'treats',           // Drug treats Disease
           'prevents',         // Drug prevents Disease
           'encodes',          // Gene encodes Protein
           'interacts_with',   // Protein interacts with Protein
           'associated_with',  // Gene associated with Disease
           'inhibits',         // Drug inhibits Protein
           'activates',        // Drug activates Protein
           'symptom_of',       // Symptom symptom of Disease
           'risk_factor',      // Gene risk factor for Disease
           'biomarker_of',     // Protein biomarker of Disease
           'side_effect_of'    // Symptom side effect of Drug
         ],
        
         legal: [
           'cites',
           'references',
           'supersedes',
           'amends',
           'applies_to',
           'governed_by',
           'party_to',
           'ruled_by'
         ],
        
         financial: [
           'owns',
           'invests_in',
           'partners_with',
           'competes_with',
           'trades',
           'regulates',
           'reports_to'
         ],
        
         general: [
           'related_to',
           'part_of',
           'located_in',
           'works_for',
           'created_by',
           'occurs_in',
           'causes',
           'influences'
         ]
        };
        return types[domain];
    }

    private validateAndClean(relationships:any[]):ExtractedRelationship[]{
        return relationships.filter(rel=>{
            return(
                rel.source && 
          rel.target && 
          rel.relationship &&
          rel.sourceType &&
          rel.targetType &&
          rel.source.trim().length > 0 &&
          rel.target.trim().length > 0
            );
        }).map(rel=>({
            source: rel.source.trim(),
            sourceType: rel.sourceType,
            relationship: rel.relationship.toLowerCase().replace(/\s+/g, '_'),
            target: rel.target.trim(),
            targetType: rel.targetType,
            confidence: rel.confidence || 0.8,
            properties: rel.properties || {}
        }))
        .filter(rel=> rel.confidence >=0.5);
    }

    async extractBatch(
        texts:string[],
        domain:DomainType='general'
    ):Promise<ExtractedRelationship[][]>{
        const results:ExtractedRelationship[][]=[];
        for (const text of texts){
            const relationships=await this.extract(text,domain);
            results.push(relationships);

            await this.delay(100);
        }
        return results;
    }

    private delay(ms:number):Promise<void>{
        return new Promise(resolve => setTimeout(resolve,ms));
    }
}