import { GroqLLM } from '../llm/GroqLLM.js';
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
    private llm: GroqLLM;
   

    constructor(apiKey:string){
         this.llm = new GroqLLM(apiKey, 'llama-3.1-8b-instant');
    };

 async extract(
  text: string,
  domain: string = 'general'
): Promise<ExtractedRelationship[]> {
  const prompt = this.buildPrompt(text, domain);

  try {
    const response = await this.llm.chat([
      {
        role: 'system',
        content: this.getSystemPrompt(domain)
      },
      {
        role: 'user',
        content: prompt
      }
    ]);

    const content: string = response.content;
    if (!content) {
      throw new Error('No Response from LLM');
    }

    let cleaned = content.trim();
    cleaned = cleaned.replace(/``````\n?/g, '');
    
    const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      cleaned = jsonMatch[0];
    }

    const parsed = this.repairJsonObject(cleaned);
    return this.validateAndClean(parsed.relationships || []);

  } catch (error: any) {
    console.error('Relationship extraction error:', error.message);
    return [];
  }
}


    private buildPrompt(text:string,domain:string):string{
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

    private getSystemPrompt(domain:string):string{
        const prompts: Record<string,string>={
            medical: `You are a medical knowledge extraction expert specializing in relationship extraction. Extract relationships between biomedical entities with high precision. Focus on causal relationships, treatment relationships, genetic associations, and molecular interactions.`,

      legal: `You are a legal document analysis expert specializing in relationship extraction. Extract relationships between legal entities including citations, references, dependencies, and associations.`,

      financial: `You are a financial analysis expert specializing in relationship extraction. Extract relationships between financial entities including ownership, investment, partnerships, and market relationships.`,

      general: `You are a general-purpose relationship extraction expert. Extract relationships between entities including associations, hierarchies, temporal relationships, and causal links.`
        }
        return prompts[domain] || prompts['general']! ;
    }

   private getRelationshipTypes(domain:string):string[]{
    const types :Record<string,string[]> ={
      medical: [
        'causes', 'treats', 'prevents', 'encodes', 'interacts_with',
        'associated_with', 'inhibits', 'activates', 'symptom_of',
        'risk_factor', 'biomarker_of', 'side_effect_of'
      ],
      
      hotpotqa: [
        'related_to', 'directed', 'directed_by', 'created', 'created_by',
        'written_by', 'starred_in', 'portrayed', 'based_in', 'located_in',
        'part_of', 'member_of', 'named_after', 'presented_by',
        'founded', 'works_for', 'held_position', 'has_property'
      ],
      
      legal: [
        'cites', 'references', 'supersedes', 'amends',
        'applies_to', 'governed_by', 'party_to', 'ruled_by'
      ],
      
      financial: [
        'owns', 'invests_in', 'partners_with', 'competes_with',
        'trades', 'regulates', 'reports_to'
      ],
      
      general: [
        'related_to', 'part_of', 'located_in', 'works_for',
        'created_by', 'occurs_in', 'causes', 'influences'
      ]
    };
    return types[domain] || types['general']!;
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
        domain:string='general'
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
    private repairJsonObject(jsonStr: string): any {
  try {
    return JSON.parse(jsonStr);
  } catch (e) {
    console.log('Attempting to repair truncated JSON...');
    
    let repaired = jsonStr.trim();
    
    const relationshipsMatch = repaired.match(/"relationships"\s*:\s*\[(.*)\]/s);
    if (relationshipsMatch) {
      let relsArray = '[' + relationshipsMatch[1] + ']';
      
      const lastCompleteClose = relsArray.lastIndexOf('}');
      if (lastCompleteClose > 0) {
        const afterLastBrace = relsArray.substring(lastCompleteClose + 1).trim();
        if (afterLastBrace && afterLastBrace !== ']') {
          relsArray = relsArray.substring(0, lastCompleteClose + 1) + ']';
        }
      }
      
      try {
        const rels = JSON.parse(relsArray);
        console.log(`Repaired! Recovered ${rels.length} relationships`);
        return { relationships: rels };
      } catch (e2) {
        return { relationships: [] };
      }
    }
    
    return { relationships: [] };
  }
}

      getCacheStats() {
    return this.llm.getCacheStats();
  }

}