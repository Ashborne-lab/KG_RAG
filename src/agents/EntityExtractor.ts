import { GroqLLM } from '../llm/GroqLLM.js'; 
import type { Schema } from "../Schema.js";

export interface ExtractedEntity {
  text: string;
  type: string;
  properties?: Record<string, any>;
  confidence?: number;
}

export interface ExtractionResult {
  entities: ExtractedEntity[];
  processingTime: number;
}

/**
 * EntityExtractor - Schema-Driven Entity Extraction
 * 
 * NEW: Works with ANY schema (medical, story, BC5CDR, legal, etc.)
 * No more hardcoded domain prompts!
 */
export class EntityExtractor {
 private llm: GroqLLM;

  private schema: Schema;

  constructor(apiKey: string, schema: Schema) {
    this.llm = new GroqLLM(apiKey, 'llama-3.1-8b-instant');
    this.schema = schema;
  }

  
async extract(text: string): Promise<ExtractedEntity[]> {
  const systemPrompt = this.getSystemPrompt();
  
  try {
    const response = await this.llm.chat([
      {
        role: 'system',
        content: systemPrompt
      },
      {
        role: 'user',
        content: `Extract entities from the following text. Return ONLY valid JSON array format, no other text:\n\n${text}`
      }
    ]);

    const content: string = response.content || '[]';
    
    let entities: ExtractedEntity[];
    try {
      const cleanContent = this.cleanJsonResponse(content);
      entities = this.repairJsonArray(cleanContent);
    } catch (parseError) {
      console.error('JSON parse error:', parseError);
      console.error('Raw content:', content);
      return [];
    }

    const validTypes = new Set(this.schema.entityTypes.map(et => et.name));
    const validEntities = entities.filter(e => validTypes.has(e.type));

    const deduplicated = this.deduplicateEntities(validEntities);

    return deduplicated.map(e => ({
      text: e.text,
      type: e.type,
      properties: e.properties || {},
      confidence: e.confidence || 0.8
    }));

  } catch (error) {
    console.error('Entity extraction error:', error);
    return [];
  }
}

private deduplicateEntities(entities: ExtractedEntity[]): ExtractedEntity[] {
  const seen = new Map<string, ExtractedEntity>();
  
  for (const entity of entities) {
    const normalized = entity.text.toLowerCase().trim();
    
    if (!seen.has(normalized)) {
      seen.set(normalized, entity);
    } else {
      const existing = seen.get(normalized)!;
      if (entity.confidence && entity.confidence > (existing.confidence || 0)) {
        seen.set(normalized, entity);
      }
    }
  }
  
  return Array.from(seen.values()).slice(0, 15);
}


  private repairJsonArray(jsonStr: string): any[] {
  try {
    return JSON.parse(jsonStr);
  } catch (e) {
    console.log('  Attempting to repair truncated JSON...');
    
    
    let repaired = jsonStr.trim();
    
   
    const lastCompleteClose = repaired.lastIndexOf('}');
    if (lastCompleteClose > 0) {

      const afterLastBrace = repaired.substring(lastCompleteClose + 1).trim();
      if (afterLastBrace && afterLastBrace !== ']' && afterLastBrace !== ',') {
        // Incomplete object, cut it off
        repaired = repaired.substring(0, lastCompleteClose + 1);
      }
    }
    
   
    if (!repaired.endsWith(']')) {
      repaired += ']';
    }
    
    try {
      const parsed = JSON.parse(repaired);
      console.log(` Repaired! Recovered ${parsed.length} entities`);
      return parsed;
    } catch (e2) {
      console.error(' Could not repair JSON');
      return [];
    }
  }
}

  async extractBatch(texts: string[]): Promise<ExtractedEntity[][]> {
    const results: ExtractedEntity[][] = [];
    
    for (const text of texts) {
      const entities = await this.extract(text);
      results.push(entities);
      await this.delay(100); // Rate limiting
    }
    
    return results;
  }

  /**
   *  system prompt from schema 
   */
private getSystemPrompt(): string {
  const domain = this.schema.domain;
  const entityTypes = this.schema.entityTypes
    .map(et => `- ${et.name}${et.requiredProps ? ` (required: ${et.requiredProps.join(', ')})` : ''}`)
    .join('\n');

  //  Generate domain-specific instructions
  const extractionInstructions = this.getDomainSpecificInstructions(domain);

  let prompt = `You are an expert entity extraction system for the ${domain} domain.

Extract entities based on the following types:

${entityTypes}

${extractionInstructions}

**Output Format:**
Return a JSON array of entities (max 20):
[
  {
    "text": "entity name",
    "type": "EntityType",
    "properties": {},
    "confidence": 0.95
  }
]

Return ONLY valid JSON array, no markdown, no extra text.`;

  return prompt;
}

//  Domain-specific extraction rules
private getDomainSpecificInstructions(domain: string): string {
  const instructionMap: Record<string, string> = {
    bc5cdr: `**Extraction Rules for BC5CDR:**
1. Extract ALL chemicals (drugs, compounds, elements)
2. Extract ALL diseases (medical conditions, symptoms, disorders)
3. Use type "Chemical" for chemicals, "Disease" for diseases
4. Include meshId if mentioned (e.g., "MESH:D001241" for Aspirin)
5. Extract multi-word terms: "gastric bleeding", "breast cancer", "myocardial infarction"

**Examples:**
Input: "Aspirin-induced gastric bleeding was observed."
Output:
[
  {"text": "Aspirin", "type": "Chemical", "confidence": 0.95},
  {"text": "gastric bleeding", "type": "Disease", "confidence": 0.92}
]`,

    medical: `**Extraction Rules for Medical Domain:**
1. Extract genes, proteins, drugs, diseases
2. Use exact types from schema: ${this.schema.entityTypes.map(et => et.name).join(', ')}
3. Include properties like mutations, dosage, severity if mentioned`,

    hotpotqa: `**Extraction Rules for Knowledge QA:**
1. Extract ONLY proper nouns (people, places, organizations, works)
2. Skip generic words, verbs, adjectives
3. Maximum 15 entities per extraction
4. Use type "Entity" for all

**Examples:**
Input: "Scott Derrickson directed Doctor Strange."
Output:
[
  {"text": "Scott Derrickson", "type": "Entity", "confidence": 0.98},
  {"text": "Doctor Strange", "type": "Entity", "confidence": 0.95}
]`,

    story: `**Extraction Rules for Story Domain:**
1. Extract characters, locations, events
2. Use types from schema: ${this.schema.entityTypes.map(et => et.name).join(', ')}
3. Include properties like traits, roles, relationships`
  };

  return instructionMap[domain] || `**General Extraction Rules:**
1. Extract entities matching the types listed above
2. Be precise and avoid generic terms
3. Include relevant properties when mentioned`;
}




private getStrictDomainExamples(domain: string): string {
  const exampleMap: Record<string, string> = {
    hotpotqa: `
Input: "Scott Derrickson directed Doctor Strange. Ed Wood was an American filmmaker."
CORRECT output:
[
  {"text": "Scott Derrickson", "type": "Entity", "confidence": 0.98},
  {"text": "Doctor Strange", "type": "Entity", "confidence": 0.95},
  {"text": "Ed Wood", "type": "Entity", "confidence": 0.98}
]

WRONG output (too many):
[
  {"text": "filmmaker", "type": "Entity"},  // ❌ Generic descriptor
  {"text": "American", "type": "Entity"},    // ❌ Adjective
  {"text": "directed", "type": "Entity"}     // ❌ Verb
]`,

    medical: `
Input: "BRCA1 gene mutations cause breast cancer. Olaparib treats cancer."
CORRECT:
[
  {"text": "BRCA1", "type": "Gene", "confidence": 0.95},
  {"text": "breast cancer", "type": "Disease", "confidence": 0.90},
  {"text": "Olaparib", "type": "Drug", "confidence": 0.92}
]`,

    bc5cdr: `
Input: "Aspirin-induced gastric bleeding was observed."
CORRECT:
[
  {"text": "Aspirin", "type": "Chemical", "confidence": 0.95},
  {"text": "gastric bleeding", "type": "Disease", "confidence": 0.92}
]`
  };

  return exampleMap[domain] || `Extract ONLY proper nouns and specific named entities.`;
}


  
  private getDomainExamples(domain: string): string {
    const exampleMap: Record<string, string> = {
      medical: `
Example input: "BRCA1 gene mutations cause breast cancer. Olaparib treats cancer."
Example output:
[
  {"text": "BRCA1", "type": "Gene", "confidence": 0.95},
  {"text": "breast cancer", "type": "Disease", "confidence": 0.90},
  {"text": "Olaparib", "type": "Drug", "confidence": 0.92}
]`,

      story: `
Example input: "Harry Potter fought Voldemort at the Forbidden Forest."
Example output:
[
  {"text": "Harry Potter", "type": "Character", "confidence": 0.98},
  {"text": "Voldemort", "type": "Character", "confidence": 0.98},
  {"text": "Forbidden Forest", "type": "Location", "confidence": 0.90}
]`,

      bc5cdr: `
Example input: "Aspirin-induced gastric bleeding was observed."
Example output:
[
  {"text": "Aspirin", "type": "Chemical", "confidence": 0.95},
  {"text": "gastric bleeding", "type": "Disease", "confidence": 0.92}
]`,

      legal: `
Example input: "The Supreme Court ruled on Smith v. Jones case."
Example output:
[
  {"text": "Supreme Court", "type": "Court", "confidence": 0.98},
  {"text": "Smith v. Jones", "type": "Case", "confidence": 0.95}
]`
    };

    return exampleMap[domain] || `Extract entities as specified above.`;
  }


 
  private cleanJsonResponse(content: string): string {
    let cleaned = content.trim();
    
    // Remove markdown code blocks
    cleaned = cleaned.replace(/```/,'');
    cleaned = cleaned.replace(/```\s*/g, '');
    
    cleaned = cleaned.trim();
    
    // Extract JSON array if embedded in other text
    const jsonMatch = cleaned.match(/\[[\s\S]*\]/);
    if (jsonMatch) {
      cleaned = jsonMatch[0];
    }
    
    return cleaned.trim();
  }

  /**
   * Rate limiting delay
   */
  private delay(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

 
  getSchema(): Schema {
    return this.schema;
  }

  
  updateSchema(newSchema: Schema): void {
    this.schema = newSchema;
  }
   getCacheStats() {
    return this.llm.getCacheStats();
  }
}
