import Groq from "groq-sdk";

export type DomainType = 'medical' | 'legal' | 'financial' | 'general';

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

export class EntityExtractor {
  private groq: Groq;
  private model: string = 'llama-3.1-8b-instant';

  constructor(apiKey: string) {
    this.groq = new Groq({ apiKey });
  }

  async extract(text: string, domain: DomainType = 'general'): Promise<ExtractedEntity[]> {
    const systemPrompt = this.getSystemPrompt(domain);
    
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

      return entities.map(e => ({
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

  async extractBatch(texts: string[], domain: DomainType = 'general'): Promise<ExtractedEntity[][]> {
    const results: ExtractedEntity[][] = [];
    
    for (const text of texts) {
      const entities = await this.extract(text, domain);
      results.push(entities);
      await this.delay(100); // Rate limiting
    }
    
    return results;
  }

  private getSystemPrompt(domain: DomainType): string {
    const domainPrompts: Record<DomainType, string> = {
      medical: `You are a medical entity extraction expert. Extract entities from medical text and return them as a JSON array.

Entity types to extract:
- Gene (e.g., BRCA1, TP53)
- Protein (e.g., PARP, p53)
- Disease (e.g., breast cancer, diabetes)
- Drug (e.g., Olaparib, Metformin)
- Symptom (e.g., fatigue, nausea)
- Treatment (e.g., chemotherapy, surgery)
- Anatomy (e.g., heart, lung)
- Biomarker (e.g., HbA1c, cholesterol)

Return format (JSON array only, no other text):
[
  {
    "text": "BRCA1",
    "type": "Gene",
    "properties": {
      "chromosome": "17",
      "function": "tumor suppressor"
    },
    "confidence": 0.95
  }
]`,

      legal: `You are a legal entity extraction expert. Extract entities from legal text and return them as a JSON array.

Entity types:
- Person, Organization, Location, Date, Law, Case, Contract, Court

Return JSON array format only.`,

      financial: `You are a financial entity extraction expert. Extract entities from financial text and return them as a JSON array.

Entity types:
- Company, Person, Stock, Currency, Transaction, Market

Return JSON array format only.`,

      general: `Extract named entities from text. Return JSON array format:
[{"text": "entity name", "type": "entity type", "confidence": 0.8}]`
    };

    return domainPrompts[domain];
  }

  private cleanJsonResponse(content: string): string {
    let cleaned = content.trim();
    
    // Remove markdown code blocks (`````` or ``````)
    const codeBlockJsonStart = '```';
    const codeBlockGeneric = '```';
    
    if (cleaned.startsWith(codeBlockJsonStart)) {
      cleaned = cleaned.substring(codeBlockJsonStart.length);
    } else if (cleaned.startsWith(codeBlockGeneric)) {
      cleaned = cleaned.substring(codeBlockGeneric.length);
    }
    
    // Remove trailing code block marker
    if (cleaned.endsWith(codeBlockGeneric)) {
      cleaned = cleaned.substring(0, cleaned.length - codeBlockGeneric.length);
    }
    
    cleaned = cleaned.trim();
    
    // Extract JSON array if embedded in other text
    const jsonMatch = cleaned.match(/\[[\s\S]*\]/);
    if (jsonMatch) {
      cleaned = jsonMatch[0];
    }
    
    return cleaned.trim();
  }

  private delay(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}
