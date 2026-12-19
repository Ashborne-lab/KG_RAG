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
    this.llm = new GroqLLM(keyArray, 'qwen/qwen3.6-27b');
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

      // Try to find JSON with "relationships" key anywhere in the response
      // (LLM sometimes outputs reasoning text before/after the JSON)
      const relMatch = cleaned.match(/\{[\s\S]*"relationships"\s*:\s*\[/); 
      if (relMatch) {
        const startIdx = cleaned.indexOf(relMatch[0]);
        // Find the matching closing brace from this position
        const fromStart = cleaned.substring(startIdx);
        const lastBrace = fromStart.lastIndexOf('}');
        if (lastBrace !== -1) {
          cleaned = fromStart.substring(0, lastBrace + 1);
        }
      } else {
        // Fallback: try basic brace extraction
        const openBrace = cleaned.indexOf('{');
        const lastBrace = cleaned.lastIndexOf('}');
        
        if (openBrace === -1 || lastBrace === -1) {
          if (cleaned.trim().startsWith('[')) {
             cleaned = `{ "relationships": ${cleaned} }`;
          } else {
             return []; 
          }
        } else {
          cleaned = cleaned.substring(openBrace, lastBrace + 1);
        }
      }

      const parsed = this.repairJsonObject(cleaned);
      // CRITICAL FIX: Pass the parsed relationships through the permissive cleaner
      const rels = this.validateAndClean(parsed.relationships || []);
      return rels;

    } catch (error: any) {
      console.error('Relationship extraction error:', error.message);
      return [];
    }
  }

  private getSystemPrompt(): string {
    const entityTypes = this.schema.entityTypes.map(et => et.name).join(', ');
    
    // We strictly list allowed relations, BUT the code will handle hallucinations gracefully now
    const relationshipRules = this.schema.relationTypes.map(rt => {
        const from = Array.isArray(rt.fromTypes) ? rt.fromTypes.join('|') : rt.fromTypes;
        const to = Array.isArray(rt.toTypes) ? rt.toTypes.join('|') : rt.toTypes;
        return `- ${from} --[${rt.name}]--> ${to}`;
    }).join('\n');

    let examplesSection = "";
    const relExamples = (this.schema as any).relationExtractionExamples || this.schema.extractionExamples;
    if (relExamples && relExamples.length > 0) {
      examplesSection = `
FEW-SHOT EXAMPLES:
${relExamples.map((ex: any, i: number) => `
Example ${i + 1}:
Input: "${ex.text}"
Output:
${JSON.stringify({ relationships: ex.output }, null, 2)}
`).join('\n')}
`;
    }

    return `You are a precise Knowledge Graph Relationship Extractor.

YOUR GOAL: Extract relationships between entities.

VALID ENTITY TYPES: ${entityTypes}

PREFERRED RELATIONSHIPS (Use these if possible, but describe the relationship accurately even if not in this list):
${relationshipRules}

CRITICAL RULES:
1. Extract relationships between entities with **high precision**.
2. DO NOT create duplicate relationships.
3. If an entity has a specific attribute (e.g., "American director"), EXTRACT IT as a relationship (Director --[nationality]--> American).
4. Extract property relationships: nationality, occupation, location.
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
IMPORTANT: Respond with ONLY the JSON object. Do NOT include any reasoning, explanation, or thinking. Start your response with { and end with }.

${contextSection}CURRENT TEXT:
${text}`;
  }

  private validateAndClean(relationships: any[]): ExtractedRelationship[] {
    // 1. Get allowed relation names from schema for checking
    const allowedRelations = new Set(this.schema.relationTypes.map(rt => rt.name));
    const fallbackRelation = 'related_to';

    const filtered = relationships.filter(rel => {
      const passes = (
        rel.source &&
        rel.target &&
        rel.relationship &&
        rel.source.trim().length > 0 &&
        rel.target.trim().length > 0
      );
      return passes;
    });
    
    const mapped = filtered.map(rel => {
      let relType = rel.relationship.toLowerCase().replace(/\s+/g, '_');
      
      // CRITICAL FIX: If the relationship is not in the schema, REMAP it instead of deleting it.
      if (!allowedRelations.has(relType)) {
          // Check if 'related_to' exists in schema (it should)
          if (allowedRelations.has(fallbackRelation)) {
             relType = fallbackRelation; 
             // Store original type in properties so we don't lose the nuance
             if (!rel.properties) rel.properties = {};
             rel.properties.original_type = rel.relationship;
          }
      }

      return {
        source: rel.source.trim(),
        sourceType: rel.sourceType || 'Entity',
        relationship: relType,
        target: rel.target.trim(),
        targetType: rel.targetType || 'Entity',
        confidence: rel.confidence || 0.8,
        properties: rel.properties || {}
      };
    });
    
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