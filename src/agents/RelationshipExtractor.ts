import { GroqLLM } from '../llm/GroqLLM.js';

export interface ExtractedRelationship {
  source: string;
  sourceType: string;
  relationship: string;
  target: string;
  targetType: string;
  confidence?: number;
  properties?: Record<string, any>;
}

export class RelationshipExtractor {
  private llm: GroqLLM;

  constructor(apiKeys: string | string[]) {
    const keyArray = typeof apiKeys === 'string' ? [apiKeys] : apiKeys;
    this.llm = new GroqLLM(keyArray, 'llama-3.1-8b-instant');
  }

  async extract(
    text: string,
    domain: string = 'general'
  ): Promise<ExtractedRelationship[]> {
    console.log('   📞 extract() called with domain:', domain);
    return this.extractWithContext(text, '', domain);
  }

  async extractWithContext(
    text: string,
    parentContext: string,
    domain: string = 'general'
  ): Promise<ExtractedRelationship[]> {
    const prompt = this.buildPrompt(text, parentContext, domain);

    try {
      console.log('   📝 Calling LLM for relationship extraction...');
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

      console.log('   ✅ LLM response received');
      const content: string = response.content;
      if (!content) {
        throw new Error('No Response from LLM');
      }

      console.log('   📋 LLM response length:', content.length);
      if (content.length < 1000) {
        console.log('   📋 Full response:', content);
      } else {
        console.log('   📋 Response start:', content.substring(0, 500));
        console.log('   📋 Response end:', content.substring(content.length - 200));
      }

      let cleaned = content.trim();
      cleaned = cleaned.replace(/```\json\s*/g, '');
      cleaned = cleaned.replace(/```\s*/g, '');

      // Extract JSON object - find opening brace and last closing brace
      const openBrace = cleaned.indexOf('{');
      if (openBrace === -1) {
        throw new Error('No JSON object found in response');
      }
      
      // Use last closing brace to handle truncated JSON
      const lastBrace = cleaned.lastIndexOf('}');
      if (lastBrace === -1) {
        throw new Error('No closing brace found in response');
      }
      
      cleaned = cleaned.substring(openBrace, lastBrace + 1);

      console.log('   🧹 Cleaned response (first 300 chars):', cleaned.substring(0, 300));
      const parsed = this.repairJsonObject(cleaned);
      console.log('   🔍 Parsed object:', JSON.stringify(parsed).substring(0, 300));
      console.log('   🔍 parsed.relationships type:', typeof parsed.relationships, 'isArray:', Array.isArray(parsed.relationships));
      if (parsed.relationships) {
        console.log('   🔍 parsed.relationships length:', parsed.relationships.length);
        if (parsed.relationships.length > 0) {
          console.log('   🔍 First relationship:', JSON.stringify(parsed.relationships[0]));
        }
      }
      const rels = this.validateAndClean(parsed.relationships || []);
      console.log(`   ✓ Found ${rels.length} relationships`);
      return rels;

    } catch (error: any) {
      console.error('Relationship extraction error:', error.message);
      console.error('Full error:', error);
      return [];
    }
  }

 private buildPrompt(text: string, parentContext: string, domain: string): string {
  const relationshipTypes = this.getRelationshipTypes(domain);

  const contextSection = parentContext
    ? `PARENT CONTEXT (use this to infer implicit relationships):
${parentContext}

`
    : '';

  return `Extract ALL relationships between entities in the following text.

${contextSection}CURRENT TEXT:
${text}

SUGGESTED RELATIONSHIP TYPES:
${relationshipTypes.join(', ')}

CRITICAL INSTRUCTIONS:
1. Extract EVERY relationship you can find (aim for 5-20 relationships minimum)
2. **ALWAYS link people to dates**: If a person died/was born in a year, create relationship
3. **ALWAYS link events to dates**: If event occurred/ended in a date, create relationship
4. Extract property relationships: nationality, occupation, location
5. Extract organizational relationships: played_for, works_for, founded_by
6. Extract temporal relationships: started_in, ended_in, occurred_during
7. Create descriptive relationship types if not in suggested list
8. Extract multi-hop: If A defeated B, and B was in War C, extract both relationships

MANDATORY TEMPORAL EXTRACTION:
- Person + birth year → [born_in] using YEAR ONLY (e.g., "1966" not "January 16, 1966")
- Person + death year → [died_in] using YEAR ONLY (e.g., "2014" not "February 10, 2014")
- Event + start year → [started_in] using YEAR ONLY
- Event + end year → [ended_in] using YEAR ONLY
- Person + nationality → [has_nationality]

**CRITICAL: For temporal relationships, use ONLY the 4-digit YEAR as the target entity!**
Examples:
- CORRECT: "Ed Wood" --[born_in]--> "1924"
- WRONG: "Ed Wood" --[born_in]--> "October 10, 1924"
- CORRECT: "Shirley Temple" --[died_in]--> "2014"
- WRONG: "Shirley Temple" --[died_in]--> "February 10, 2014"


Return JSON in this EXACT format:
{
  "relationships": [
    {
      "source": "source entity name",
      "sourceType": "Entity",
      "relationship": "relationship_type",
      "target": "target entity name",
      "targetType": "Entity",
      "confidence": 0.95,
      "properties": {"context": "additional info"}
    }
  ]
}

EXAMPLE 1:
Input: "Alexander Kerensky was defeated by Bolsheviks in the Russian Civil War that ended in October 1922."
Output:
{
  "relationships": [
    {"source": "Alexander Kerensky", "sourceType": "Entity", "relationship": "defeated_by", "target": "Bolsheviks", "targetType": "Entity", "confidence": 0.95},
    {"source": "Russian Civil War", "sourceType": "Entity", "relationship": "involved", "target": "Alexander Kerensky", "targetType": "Entity", "confidence": 0.90},
    {"source": "Russian Civil War", "sourceType": "Entity", "relationship": "involved", "target": "Bolsheviks", "targetType": "Entity", "confidence": 0.90},
    {"source": "Russian Civil War", "sourceType": "Entity", "relationship": "ended_in", "target": "October 1922", "targetType": "Entity", "confidence": 0.98}
  ]
}

EXAMPLE 2:
Input: "Lee Hazlewood wrote 'These Boots Are Made for Walkin'. He died in 2007. Nancy Sinatra is American."
Output:
{
  "relationships": [
    {"source": "Lee Hazlewood", "sourceType": "Entity", "relationship": "wrote", "target": "These Boots Are Made for Walkin", "targetType": "Entity", "confidence": 0.98},
    {"source": "Lee Hazlewood", "sourceType": "Entity", "relationship": "died_in", "target": "2007", "targetType": "Entity", "confidence": 0.98},
    {"source": "These Boots Are Made for Walkin", "sourceType": "Entity", "relationship": "performed_by", "target": "Nancy Sinatra", "targetType": "Entity", "confidence": 0.90},
    {"source": "Nancy Sinatra", "sourceType": "Entity", "relationship": "has_nationality", "target": "American", "targetType": "Entity", "confidence": 0.95}
  ]
}

Extract AT LEAST 5 relationships. More is better!`;
}


  private getSystemPrompt(domain: string): string {
    const prompts: Record<string, string> = {
      medical: `You are a medical knowledge extraction expert specializing in relationship extraction. Extract relationships between biomedical entities with high precision. Focus on causal relationships, treatment relationships, genetic associations, and molecular interactions.`,

      hotpotqa: `You are a knowledge graph construction expert. Extract ALL relationships between entities with high precision. 

CRITICAL RULES:
1. Extract temporal relationships: started_in, ended_in, occurred_during
2. Extract causal relationships: caused_by, led_to, resulted_in
3. Extract social relationships: defeated_by, allied_with, opposed_by
4. Create descriptive relationship types: has_nationality, worked_at, portrayed_by, held_position, founded_by
5. Extract event-entity relationships: involved, participated_in, witnessed
6. Extract properties as relationships when they connect entities

Examples of good extraction:
- "Russian Civil War" --[ended_in]--> "October 1922"
- "Alexander Kerensky" --[defeated_by]--> "Bolsheviks"
- "Civil War" --[involved]--> "Kerensky"`,

      legal: `You are a legal document analysis expert specializing in relationship extraction. Extract relationships between legal entities including citations, references, dependencies, and associations.`,

      financial: `You are a financial analysis expert specializing in relationship extraction. Extract relationships between financial entities including ownership, investment, partnerships, and market relationships.`,

      general: `You are a general-purpose relationship extraction expert. Extract relationships between entities including associations, hierarchies, temporal relationships, and causal links. Create descriptive relationship types when needed.`
    };
    return prompts[domain] || prompts['general']!;
  }

  private getRelationshipTypes(domain: string): string[] {
    const types: Record<string, string[]> = {
      medical: [
        'causes', 'treats', 'prevents', 'encodes', 'interacts_with',
        'associated_with', 'inhibits', 'activates', 'symptom_of',
        'risk_factor', 'biomarker_of', 'side_effect_of'
      ],

      hotpotqa: [
        'related_to', 'directed', 'directed_by', 'created', 'created_by',
        'written_by', 'starred_in', 'portrayed', 'based_in', 'located_in',
        'part_of', 'member_of', 'named_after', 'presented_by',
        'founded', 'works_for', 'held_position', 'has_property',
        'defeated_by', 'allied_with', 'opposed_by',
        'started_in', 'ended_in', 'occurred_during',
        'involved', 'participated_in', 'caused_by', 'led_to'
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
        'created_by', 'occurs_in', 'causes', 'influences',
        'started_in', 'ended_in', 'involved', 'defeated_by'
      ]
    };
    return types[domain] || types['general']!;
  }

  private validateAndClean(relationships: any[]): ExtractedRelationship[] {
    console.log('   🔧 validateAndClean input length:', relationships.length);
    if (relationships.length > 0) {
      console.log('   🔧 First input rel:', JSON.stringify(relationships[0]));
    }
    
    const filtered = relationships.filter(rel => {
      const passes = (
        rel.source &&
        rel.target &&
        rel.relationship &&
        rel.sourceType &&
        rel.targetType &&
        rel.source.trim().length > 0 &&
        rel.target.trim().length > 0
      );
      if (!passes && relationships.length < 5) {
        console.log('   🔧 Filtered out:', JSON.stringify(rel));
      }
      return passes;
    });
    console.log('   🔧 After filter:', filtered.length, 'relationships');
    
    const mapped = filtered.map(rel => ({
      source: rel.source.trim(),
      sourceType: rel.sourceType,
      relationship: rel.relationship.toLowerCase().replace(/\s+/g, '_'),
      target: rel.target.trim(),
      targetType: rel.targetType,
      confidence: rel.confidence || 0.8,
      properties: rel.properties || {}
    }));
    
    const final = mapped.filter(rel => rel.confidence >= 0.5);
    console.log('   🔧 After confidence filter:', final.length);
    return final;
  }

  async extractBatch(
    texts: string[],
    domain: string = 'general'
  ): Promise<ExtractedRelationship[][]> {
    const results: ExtractedRelationship[][] = [];
    for (const text of texts) {
      const relationships = await this.extract(text, domain);
      results.push(relationships);

      await this.delay(100);
    }
    return results;
  }

  private delay(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  private repairJsonObject(jsonStr: string): any {
    try {
      const parsed = JSON.parse(jsonStr);
      console.log('   ✨ JSON parsed successfully, relationships length:', parsed.relationships?.length || 0);
      return parsed;
    } catch (e: any) {
      console.log('   ⚠️ JSON parse failed:', e.message);
      console.log('   ⚠️ String length:', jsonStr.length, 'Last 100 chars:', jsonStr.substring(Math.max(0, jsonStr.length - 100)));

      let repaired = jsonStr.trim();

      // Try to match with closing bracket first (complete JSON)
      let relationshipsMatch = repaired.match(/"relationships"\s*:\s*\[(.*)\]/s);
      
      // If that fails, try without closing bracket (truncated JSON)
      if (!relationshipsMatch) {
        relationshipsMatch = repaired.match(/"relationships"\s*:\s*\[(.*)/s);
      }
      
      if (relationshipsMatch) {
        let relsArray = '[' + relationshipsMatch[1];
        
        
        const lastCompleteClose = relsArray.lastIndexOf('}');
        if (lastCompleteClose > 0) {
          relsArray = relsArray.substring(0, lastCompleteClose + 1) + ']';
        } else {
        
          console.log('   ❌ No complete objects in relationships array');
          return { relationships: [] };
        }

        try {
          const rels = JSON.parse(relsArray);
          console.log(`✨ Repaired! Recovered ${rels.length} relationships`);
          return { relationships: rels };
        } catch (e2: any) {
          console.log('   ❌ Repair also failed:', e2.message);
          return { relationships: [] };
        }
      }

      console.log('   ❌ Could not find relationships in response');
      return { relationships: [] };
    }
  }

  getCacheStats() {
    return this.llm.getCacheStats();
  }
}
