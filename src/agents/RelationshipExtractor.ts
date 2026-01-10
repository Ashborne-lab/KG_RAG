import { GroqLLM } from '../llm/GroqLLM.js';
import type { Schema } from "../Schema.js";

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
  private schema: Schema;

  constructor(apiKeys: string | string[], schema: Schema) {
    const keyArray = typeof apiKeys === 'string' ? [apiKeys] : apiKeys;
    this.llm = new GroqLLM(keyArray, 'llama-3.1-8b-instant');
    this.schema = schema;
  }

  async extract(text: string): Promise<ExtractedRelationship[]> {
    return this.extractWithContext(text, '');
  }

  async extractWithContext(
    text: string,
    parentContext: string
  ): Promise<ExtractedRelationship[]> {
    const systemPrompt = this.getSystemPrompt();
    const userPrompt = this.getUserPrompt(text, parentContext);

    try {
      const response = await this.llm.chat([
        {
          role: 'system',
          content: systemPrompt
        },
        {
          role: 'user',
          content: userPrompt
        }
      ]);

      const content: string = response.content;
      if (!content) {
        throw new Error('No Response from LLM');
      }

      let cleaned = content.trim();
      cleaned = cleaned.replace(/```json\s*/g, '');
      cleaned = cleaned.replace(/```\s*/g, '');

      // Extract JSON object
      const openBrace = cleaned.indexOf('{');
      const lastBrace = cleaned.lastIndexOf('}');
      
      if (openBrace === -1 || lastBrace === -1) {
        // Fallback: try to repair if it looks like a list
        if (cleaned.trim().startsWith('[')) {
           cleaned = `{ "relationships": ${cleaned} }`;
        } else {
           throw new Error('No JSON object found');
        }
      } else {
        cleaned = cleaned.substring(openBrace, lastBrace + 1);
      }

      const parsed = this.repairJsonObject(cleaned);
      const rels = this.validateAndClean(parsed.relationships || []);
      return rels;

    } catch (error: any) {
      console.error('Relationship extraction error:', error.message);
      return [];
    }
  }

  private getSystemPrompt(): string {
    // 1. Entity Context (Brief)
    const entityTypes = this.schema.entityTypes.map(et => et.name).join(', ');

    // 2. Dynamic Relation Rules from Schema
    const relationshipRules = this.schema.relationTypes.map(rt => {
        const from = Array.isArray(rt.fromTypes) ? rt.fromTypes.join('|') : rt.fromTypes;
        const to = Array.isArray(rt.toTypes) ? rt.toTypes.join('|') : rt.toTypes;
        return `- ${from} --[${rt.name}]--> ${to}`;
    }).join('\n');

    // 3. Dynamic Few-Shot Examples (Wrapped in "relationships" object)
    let examplesSection = "";
    if (this.schema.extractionExamples && this.schema.extractionExamples.length > 0) {
      examplesSection = `
FEW-SHOT EXAMPLES:
${this.schema.extractionExamples.map((ex, i) => `
Example ${i + 1}:
Input: "${ex.text}"
Output:
${JSON.stringify({ relationships: ex.output }, null, 2)}
`).join('\n')}
`;
    }

    return `You are a precise Knowledge Graph Relationship Extractor.

YOUR GOAL: Extract relationships between entities that strictly adhere to the following schema.

VALID ENTITY TYPES: ${entityTypes}

ALLOWED RELATIONSHIP PATTERNS:
${relationshipRules}

CRITICAL RULES:
1. Extract relationships between entities with **high precision**.
2. DO NOT create duplicate relationships.
3. If temporal properties exist (e.g. timestamps), link them using appropriate relations if defined in schema.
4. Extract property relationships: nationality, occupation, location (if in schema).
5. Extract temporal relationships: started_in, ended_in (if in schema).
${examplesSection}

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
}`;
  }

  private getUserPrompt(text: string, parentContext: string): string {
    const contextSection = parentContext
      ? `PARENT CONTEXT (use this to infer implicit relationships):
${parentContext}

`
      : '';

    return `Extract ALL relationships from the text below.

${contextSection}CURRENT TEXT:
${text}`;
  }

  private validateAndClean(relationships: any[]): ExtractedRelationship[] {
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
      return passes;
    });
    
    const mapped = filtered.map(rel => ({
      source: rel.source.trim(),
      sourceType: rel.sourceType,
      relationship: rel.relationship.toLowerCase().replace(/\s+/g, '_'),
      target: rel.target.trim(),
      targetType: rel.targetType,
      confidence: rel.confidence || 0.8,
      properties: rel.properties || {}
    }));
    
    // Deduplicate identical source|relationship|target triples
    const seen = new Set<string>();
    const deduplicated = mapped.filter(rel => {
      const key = `${rel.source}|${rel.relationship}|${rel.target}`.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return rel.confidence >= 0.5;
    });

    return deduplicated;
  }

  async extractBatch(
    texts: string[],
  ): Promise<ExtractedRelationship[][]> {
    const results: ExtractedRelationship[][] = [];
    for (const text of texts) {
      const relationships = await this.extract(text);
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
      return JSON.parse(jsonStr);
    } catch (e: any) {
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
          return { relationships: [] };
        }

        try {
          const rels = JSON.parse(relsArray);
          return { relationships: rels };
        } catch (e2: any) {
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