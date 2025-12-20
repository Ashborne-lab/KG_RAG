import Groq from "groq-sdk";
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
  private groq: Groq;
  private model: string = 'llama-3.1-8b-instant';
  private schema: Schema;

  constructor(apiKey: string, schema: Schema) {
    this.groq = new Groq({ apiKey });
    this.schema = schema;
  }

  
  async extract(text: string): Promise<ExtractedEntity[]> {
    const systemPrompt = this.getSystemPrompt();
    
    try {
      const response = await this.groq.chat.completions.create({
        model: this.model,
        messages: [
          {
            role: 'system',
            content: systemPrompt
          },
          {
            role: 'user',
            content: `Extract entities from the following text. Return ONLY valid JSON array format, no other text:\n\n${text}`
          }
        ],
        temperature: 0.1,
        max_tokens: 1000
      });

      const content = response.choices[0]?.message?.content || '[]';
      
      let entities: ExtractedEntity[];
      try {
        const cleanContent = this.cleanJsonResponse(content);
        entities = JSON.parse(cleanContent);
      } catch (parseError) {
        console.error('JSON parse error:', parseError);
        console.error('Raw content:', content);
        return [];
      }

      // Filter: Only keep entities with valid types per schema
      const validTypes = new Set(this.schema.entityTypes.map(et => et.name));
      const validEntities = entities.filter(e => validTypes.has(e.type));

      return validEntities.map(e => ({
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
      .map(et => {
        const props = et.requiredProps ? ` (properties: ${et.requiredProps.join(', ')})` : '';
        return `- ${et.name}${props}`;
      })
      .join('\n');

    // Base prompt structure
    let prompt = `You are an expert entity extraction system for the ${domain} domain.

Extract entities from text and return them as a JSON array.

**Entity Types to Extract:**
${entityTypes}

**Instructions:**
1. Identify all entities of the above types
2. Extract their names/text exactly as they appear
3. Add relevant properties if available
4. Assign confidence scores (0.0-1.0)

**Output Format (JSON array ONLY, no other text):**
[
  {
    "text": "entity name",
    "type": "EntityType",
    "properties": {
      "key": "value"
    },
    "confidence": 0.95
  }
]

**Examples for ${domain} domain:**
`;

    
    const examples = this.getDomainExamples(domain);
    prompt += examples;

    return prompt;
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
}
