import { GroqLLM } from '../llm/GroqLLM.js'; 
import type { Schema } from "../Schema.js";

export interface ExtractedEntity {
  text: string;
  type: string;
  properties?: Record<string, any>;
  confidence?: number;
  aliases?: string[];
}

export interface ExtractionResult {
  entities: ExtractedEntity[];
  processingTime: number;
}

export class EntityExtractor {
  private llm: GroqLLM;
  private schema: Schema;
  private STOP_WORDS = new Set([
      'what', 'who', 'where', 'when', 'which', 'how', 'why',
      'is', 'are', 'was', 'were', 'the', 'a', 'an'
  ]);
  constructor(apiKeys: string | string[], schema: Schema) {
    const keyArray = typeof apiKeys === 'string' ? [apiKeys] : apiKeys;
    this.llm = new GroqLLM(keyArray, 'qwen/qwen3.6-27b');
    this.schema = schema;
  }
  async extractSearchTerms(query: string): Promise<string[]> {
    try {
        const response = await this.llm.chat([
            {
                role: 'system',
                content: `You are a Keyword Extractor for a search engine. 
Extract the Proper Nouns, Specific Subjects, or Technical Terms from the user's question.
Return ONLY a JSON array of strings. 
Do not include stopwords (who, what, where).
Example: "What science fantasy series has enslaved worlds?" -> ["science fantasy", "series", "enslaved worlds"]`
            },
            { role: 'user', content: query }
        ]);

        const content = this.cleanJsonResponse(response.content || "[]");
        const terms: string[] = JSON.parse(content);
        
        // Filter out short garbage or stopwords
        return terms
            .map(t => t.trim())
            .filter(t => t.length > 2 && !this.STOP_WORDS.has(t.toLowerCase()));

    } catch (e) {
        console.error("LLM Extraction failed, falling back to basic split", e);
        return query.split(' ').filter(w => w.length > 3 && !this.STOP_WORDS.has(w.toLowerCase()));
    }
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
        entities = this.filterInvalidEntities(entities);
        
      } catch (parseError) {
        console.error('JSON parse error:', parseError);
        return [];
      }

      const validTypes = new Set(this.schema.entityTypes.map(et => et.name));
      const validEntities = entities.filter(e => validTypes.has(e.type));

      const deduplicated = this.deduplicateEntities(validEntities);

      return deduplicated.map(e => ({
        text: e.text,
        type: e.type,
        properties: e.properties || {},
        confidence: e.confidence || 0.8,
        aliases: e.aliases || []
      }));

    } catch (error) {
      console.error('Entity extraction error:', error);
      return [];
    }
  }

  async extractWithProperties(text: string): Promise<ExtractedEntity[]> {
    const systemPrompt = this.getSystemPrompt();
    const maxAttempts = 2;
    
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        const userContent = attempt === 0
          ? `Extract entities with ALL their properties from this text:\n\n${text}\n\nReturn JSON array only.`
          : `Extract ALL named entities (people, places, organizations, concepts, etc.) from this text. You MUST return at least one entity if the text mentions any proper nouns or specific things.\n\n${text}\n\nReturn JSON array of objects with "text", "type", and "properties" fields.`;

        const response = await this.llm.chat([
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userContent }
        ]);

        const content: string = response.content || '[]';
        const cleanContent = this.cleanJsonResponse(content);
        let entities = this.repairJsonArray(cleanContent);
        entities = this.filterInvalidEntities(entities);
        const validTypes = new Set(this.schema.entityTypes.map(et => et.name));
        const validEntities = entities.map(e => {
    if (validTypes.has(e.type)) return e;
    return { ...e, type: 'Concept' };
  });

        const result = this.deduplicateEntities(validEntities);
        
        if (result.length > 0 || attempt === maxAttempts - 1) {
          return result;
        }
        
        // LLM returned empty — retry with a different prompt
        console.log('   ⚠️ LLM returned 0 entities, retrying with explicit prompt...');
      } catch (error) {
        console.error('Property extraction error:', error);
        return [];
      }
    }
    return [];
  }

 private getSystemPrompt(): string {
    
    const entityDefinitions = this.schema.entityTypes.map(et => {
      let def = `- **${et.name}**`;
      if (et.requiredProps && et.requiredProps.length > 0) {
        def += ` (Required attributes: ${et.requiredProps.join(', ')})`;
      }
      return def;
    }).join('\n');

    
    const relationshipRules = this.schema.relationTypes.map(rt => {
        const from = Array.isArray(rt.fromTypes) ? rt.fromTypes.join('|') : rt.fromTypes;
        const to = Array.isArray(rt.toTypes) ? rt.toTypes.join('|') : rt.toTypes;
        return `- ${from} --[${rt.name}]--> ${to}`;
    }).join('\n');

    
  let examplesSection = "";
    
    if (this.schema.extractionExamples && this.schema.extractionExamples.length > 0) {
      examplesSection = `
FEW-SHOT EXAMPLES (Follow this format exactly):
${this.schema.extractionExamples.map((ex, i) => `
Example ${i + 1}:
Input: "${ex.text}"
Output:
${JSON.stringify(ex.output, null, 2)}
`).join('\n')}
`;
    }

    return `You are a precise Knowledge Graph Extraction system.
  
YOUR GOAL: Extract entities that strictly adhere to the following schema.

ALLOWED ENTITY TYPES:
${entityDefinitions}

RELATIONSHIP CONTEXT:
${relationshipRules}

EXTRACTION RULES:
1. If the context is long, summarize internally first.
2. Extract entities as NOUN PHRASES only.
3. If an entity type is "Event" or has temporal properties, extract valid timestamps (YYYY).
4. Merge aliases.
${examplesSection}

Output MUST be a valid JSON array.`;
  }

  private filterInvalidEntities(entities: ExtractedEntity[]): ExtractedEntity[] {
    const filtered: ExtractedEntity[] = [];
    
    const stopwords = new Set([
      'the', 'a', 'an', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for',
      'of', 'with', 'from', 'by', 'about', 'as', 'into', 'through',
      'was', 'were', 'is', 'are', 'been', 'be', 'being', 'have', 'has', 'had',
      'what', 'which', 'who', 'when', 'where', 'why', 'how',
      'unknown', 'none', 'n/a'
    ]);
    
    const partialDatePattern = /^(january|february|march|april|may|june|july|august|september|october|november|december)\s+\d{1,2}$/i;
    const fullDatePattern = /^(january|february|march|april|may|june|july|august|september|october|november|december)\s+\d{1,2},?\s+\d{4}$/i;
    const monthOnlyPattern = /^(january|february|march|april|may|june|july|august|september|october|november|december)$/i;
    
    const yearPattern = /^\d{4}$/;
    const yearRangePattern = /^\d{4}-\d{4}$/;
    
    for (const entity of entities) {

      if (!entity || typeof entity !== 'object') continue;

      //  common LLM mistakes (using 'name' instead of 'text')
      // @ts-ignore - explicitly handling bad input
      if (!entity.text && entity.name) entity.text = entity.name;

      // 3. CRITICAL: Skip if text is still missing or not a string
      if (!entity.text || typeof entity.text !== 'string') {
          continue; 
      }
      const text = entity.text.toLowerCase().trim();
      
      if (stopwords.has(text)) {
        continue;
      }
      
      if (partialDatePattern.test(text)) {
        continue;
      }
      
      if (fullDatePattern.test(text)) {
        const yearMatch = text.match(/\d{4}/);
        if (yearMatch) {
          const year = yearMatch[0];
          if (!filtered.some(e => e.text === year)) {
            filtered.push({
              text: year,
              type: entity.type,
              properties: entity.properties || {},     
              confidence: entity.confidence || 0.95,   
              aliases: entity.aliases || []             
            });
          }
        }
        continue;
      }
      
      if (monthOnlyPattern.test(text)) {
        continue;
      }
      
      if (yearPattern.test(text) || yearRangePattern.test(text)) {
        filtered.push(entity);
        continue;
      }
      
      if (text.length < 2) {
        continue;
      }
      
      if (/^\d+$/.test(text) && text.length !== 4) {
        continue;
      }
      
      filtered.push(entity);
    }
    
    return filtered;
  }

  private deduplicateEntities(entities: ExtractedEntity[]): ExtractedEntity[] {
    const stopwords = new Set([
      'the', 'a', 'an', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for',
      'of', 'with', 'by', 'from', 'up', 'about', 'into', 'through', 'during',
      'what', 'which', 'who', 'when', 'where', 'why', 'how',
      'this', 'that', 'these', 'those', 'are', 'was', 'were', 'been', 'be',
      'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'could', 'should',
      'is', 'am', 'can', 'may', 'might', 'must', 'shall'
    ]);

    const filtered = entities.filter(entity => {
      const text = entity.text.toLowerCase().trim();
      
      if (stopwords.has(text)) return false;
      if (text.length === 1) return false;
      if (/^\d{1,2}$/.test(text)) return false;
      
      return true;
    });

    const seen = new Map<string, ExtractedEntity>();
    
    for (const entity of filtered) {
      const normalized = entity.text.toLowerCase().trim();
      
      if (!seen.has(normalized)) {
        seen.set(normalized, entity);
      } else {
        const existing = seen.get(normalized)!;
        
        if (entity.aliases && entity.aliases.length > 0) {
          existing.aliases = [...new Set([...(existing.aliases || []), ...entity.aliases])];
        }
        
        if (entity.properties) {
          existing.properties = { ...existing.properties, ...entity.properties };
        }
        
        if (entity.confidence && entity.confidence > (existing.confidence || 0)) {
          existing.confidence = entity.confidence;
        }
      }
    }
    
    for (const [key, entity] of seen.entries()) {
      if (entity.aliases) {
        for (const alias of entity.aliases) {
          const aliasNormalized = alias.toLowerCase().trim();
          if (aliasNormalized !== key && seen.has(aliasNormalized)) {
            const duplicate = seen.get(aliasNormalized)!;
            entity.properties = { ...entity.properties, ...duplicate.properties };
            seen.delete(aliasNormalized);
          }
        }
      }
    }
    
    return Array.from(seen.values());
  }

  private repairJsonArray(jsonStr: string): any[] {
    try {
      return JSON.parse(jsonStr);
    } catch (e) {
      let repaired = jsonStr.trim();
      
      const lastCompleteClose = repaired.lastIndexOf('}');
      if (lastCompleteClose > 0) {
        const afterLastBrace = repaired.substring(lastCompleteClose + 1).trim();
        if (afterLastBrace && afterLastBrace !== ']' && afterLastBrace !== ',') {
          repaired = repaired.substring(0, lastCompleteClose + 1);
        }
      }
      
      if (!repaired.endsWith(']')) {
        repaired += ']';
      }
      
      try {
        const parsed = JSON.parse(repaired);
        return parsed;
      } catch (e2) {
        return [];
      }
    }
  }

  async extractBatch(texts: string[]): Promise<ExtractedEntity[][]> {
    const results: ExtractedEntity[][] = [];
    
    for (const text of texts) {
      const entities = await this.extract(text);
      results.push(entities);
      await this.delay(100);
    }
    
    return results;
  }

  private cleanJsonResponse(content: string): string {
    let cleaned = content.trim();
    
    cleaned = cleaned.replace(/```json\s*/g, '');
    cleaned = cleaned.replace(/```\s*/g, '');
    
    cleaned = cleaned.trim();
    
    const jsonMatch = cleaned.match(/\[[\s\S]*\]/);
    if (jsonMatch) {
      cleaned = jsonMatch[0];
    }
    
    return cleaned.trim();
  }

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