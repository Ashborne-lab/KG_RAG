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
    .map(et => `- ${et.name}`)
    .join('\n');

  let prompt = `You are an expert entity extraction system for the ${domain} domain.

Extract ALL named entities (people, places, organizations, works, etc.) and their properties.

**Entity Types:**
${entityTypes}

**CRITICAL RULES:**
1. Extract ONLY proper nouns (names of specific people, places, films, books, organizations)
2. Set type to "Entity" for all
3. Include properties: nationality, occupation, location, government_position, founded_year, genre
4. Skip generic words, verbs, adjectives
5. Maximum 20 entities per extraction

**Output Format:**
[
  {
    "text": "Shirley Temple",
    "type": "Entity",
    "properties": {
      "occupation": "actress",
      "government_position": "Chief of Protocol",
      "nationality": "American"
    },
    "confidence": 0.95
  },
  {
    "text": "Kiss and Tell",
    "type": "Entity",
    "properties": {
      "type": "film",
      "year": "1945"
    },
    "confidence": 0.90
  }
]

**WRONG Extractions (DO NOT EXTRACT):**
- Generic words: "government", "position", "film", "actress" (unless part of a proper noun)
- Verbs: "directed", "portrayed", "held"
- Dates alone: "1945", "January"
- Single letters: "I", "A"

Return ONLY valid JSON array, no markdown, no extra text.`;

  return prompt;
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
