import { GroqLLM } from '../llm/GroqLLM.js';
import type { Schema } from '../Schema.js';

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


export class RegexEntityExtractor {
  private llm: GroqLLM;
  private schema: Schema;
  
 
  private readonly STOPWORDS = new Set([
  
    'the', 'a', 'an', 'this', 'that', 'these', 'those',
    
    
    'i', 'you', 'he', 'she', 'it', 'we', 'they',
    'me', 'him', 'her', 'us', 'them',
    'my', 'your', 'his', 'her', 'its', 'our', 'their',
    'mine', 'yours', 'hers', 'ours', 'theirs',
    'myself', 'yourself', 'himself', 'herself', 'itself', 'ourselves', 'themselves',
    
    // Conjunctions & Prepositions
    'and', 'or', 'but', 'nor', 'yet', 'so',
    'in', 'on', 'at', 'to', 'for', 'of', 'with', 'from', 'by',
    'about', 'as', 'into', 'through', 'during', 'before', 'after',
    'above', 'below', 'between', 'under', 'over',
    
    // Verbs (common)
    'is', 'are', 'was', 'were', 'be', 'been', 'being',
    'have', 'has', 'had', 'having',
    'do', 'does', 'did', 'doing',
    'will', 'would', 'could', 'should', 'may', 'might', 'must', 'can', 'shall',
    
    // Question words
    'what', 'which', 'who', 'whom', 'whose', 'when', 'where', 'why', 'how',
    
    // Quantifiers
    'all', 'some', 'any', 'many', 'few', 'several', 'both', 'each', 'every',
    'no', 'none', 'one', 'two', 'three', 'four', 'five',
    'more', 'most', 'less', 'least',
    
    // Transition words
    'however', 'therefore', 'thus', 'hence', 'moreover', 'furthermore',
    'also', 'too', 'only', 'just', 'even', 'still', 'yet',
    'then', 'now', 'here', 'there',
    
    // Adverbs & Adjectives
    'very', 'quite', 'rather', 'really', 'truly', 'actually',
    'other', 'another', 'such', 'same', 'own',
    
    // Gerunds & Participles (common)
    'being', 'having', 'doing', 'going', 'coming', 'making',
    'taking', 'getting', 'giving', 'working', 'using', 'following',
    'according', 'during', 'including', 'containing', 'featuring',
    
    // Comparative/temporal
    'unlike', 'instead', 'although', 'while', 'whilst',
    'originally', 'initially', 'finally', 'eventually', 'currently',
    'previously', 'formerly', 'lately', 'recently',
    
    // Misc
    'not', 'yes', 'no', 'maybe', 'perhaps', 'possibly',
    'supposed', 'supposedly', 'overall', 'amongst', 'among'
  ]);
  
  private readonly GENERIC_TERMS = new Set([
    // Months
    'january', 'february', 'march', 'april', 'may', 'june',
    'july', 'august', 'september', 'october', 'november', 'december',

    'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',

    // Expanded common/generic terms (added per hotpotqa cleanup)
    'head', 'mission', 'period', 'friendship', 'indigenous', 'general', 'embassy',
    'consulate', 'department', 'center', 'centre', 'research', 'study', 'studies',
    'program', 'programme', 'faculty', 'board', 'office', 'ground', 'senate', 'defense',
    'chairman', 'commander', 'achievement', 'consulates', 'ministry', 'grade', 'commission',

    // Organization/person roles
    'director', 'actor', 'actress', 'writer', 'author', 'singer', 'musician',
    'artist', 'painter', 'sculptor', 'composer', 'producer', 'manager',
    'president', 'senator', 'governor', 'mayor', 'minister', 'secretary',
    'professor', 'doctor', 'lawyer', 'engineer', 'scientist',

    // Media terms
    'film', 'movie', 'show', 'series', 'episode', 'season', 'album', 'song',
    'book', 'novel', 'story', 'article', 'paper', 'report',

    // Generic locations
    'city', 'town', 'village', 'county', 'state', 'country', 'nation',
    'region', 'area', 'place', 'location', 'site',

    // Organization terms (only if standalone)
    'company', 'corporation', 'organization', 'association', 'society',
    'institute', 'foundation', 'council', 'committee',

    // Time periods
    'century', 'decade', 'year', 'month', 'week', 'day',
    'morning', 'afternoon', 'evening', 'night',

    // Academic
    'university', 'college', 'school', 'academy', 'institute',

    // Numbers (spelled out)
    'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'
  ]);

  // Normalize entity text by trimming articles and cleaning whitespace
  private normalizeEntityText(text: string): string {
    return String(text)
      .replace(/^\s+|\s+$/g, '')
      .replace(/^(the|a|an)\s+/i, '')
      // remove stray mid-sentence articles like "London The High Commission"
      .replace(/\s+(the|a|an)\s+/ig, ' ')
      .replace(/[,;:\.]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  private readonly FRAGMENT_INDICATORS = new Set([
    'co', 'inc', 'corp', 'ltd', 'llc', 'llp',  // Company suffixes alone
    'mr', 'mrs', 'ms', 'dr', 'prof', 'sr', 'jr',  // Titles alone
  ]);

  constructor(apiKeys: string | string[], schema: Schema) {
    const keyArray = typeof apiKeys === 'string' ? [apiKeys] : apiKeys;
    this.llm = new GroqLLM(keyArray, 'llama-3.1-8b-instant');
    this.schema = schema;
  }

  
  async extractWithProperties(text: string): Promise<ExtractedEntity[]> {
    const startTime = Date.now();
    
 
    const rawEntities = this.extractWithRegex(text);
    
   
    const preFiltered = this.preFilter(rawEntities);
    

    const validated = this.deduplicateAndValidate(preFiltered);
    
    // Step 4: Final quality check
    const finalEntities = this.finalQualityCheck(validated);
    
    const processingTime = (Date.now() - startTime) / 1000;
    console.log(`Extracted ${finalEntities.length} entities (${processingTime.toFixed(2)}s)`);
    
    return finalEntities;
  }

  /**
   * REGEX EXTRACTION with CONSERVATIVE patterns
   */
  private extractWithRegex(text: string): ExtractedEntity[] {
    const entities: ExtractedEntity[] = [];
    const seen = new Set<string>();

    // ===== PATTERN 1: Proper Nouns (CONSERVATIVE - max 4 words) =====
    // Matches: "John Smith", "New York City" but NOT "The Co" or sentences
    const properNounPattern = /\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,3}\b/g;
    const properNouns = text.match(properNounPattern) || [];
    
    for (const noun of properNouns) {
      const cleaned = this.normalizeEntityText(noun);
      const normalized = cleaned.toLowerCase();
      if (!seen.has(normalized) && this.isValidProperNoun(cleaned)) {
        seen.add(normalized);
        entities.push({
          text: cleaned,
          type: 'Entity',
          confidence: this.calculateConfidence(cleaned, 'proper_noun'),
          properties: {},
          aliases: []
        });
      }
    }

    // ===== PATTERN 2: Acronyms (2-6 letters, ALL CAPS) =====
    // Matches: "CBS", "ABC", "FBI" but NOT "I", "A"
    const acronymPattern = /\b[A-Z]{2,6}\b/g;
    const acronyms = text.match(acronymPattern) || [];
    
    for (const acronym of acronyms) {
      const normalized = acronym.toLowerCase();
      if (!seen.has(normalized) && this.isValidAcronym(acronym)) {
        seen.add(normalized);
        entities.push({
          text: acronym,
          type: 'Entity',
          confidence: 0.90,
          properties: { acronym: true },
          aliases: []
        });
      }
    }

    // ===== PATTERN 3: Years (4-digit, 1800-2099) =====
    const yearPattern = /\b(?:1[89]\d{2}|20\d{2})\b/g;
    const years = text.match(yearPattern) || [];
    
    for (const year of years) {
      const normalized = year.toLowerCase();
      if (!seen.has(normalized)) {
        seen.add(normalized);
        entities.push({
          text: year,
          type: 'Entity',
          confidence: 0.98,
          properties: { temporal: true, year: true },
          aliases: []
        });
      }
    }

    // ===== PATTERN 4: Year Ranges =====
    const yearRangePattern = /\b(?:1[89]\d{2}|20\d{2})\s*[-–—]\s*(?:1[89]\d{2}|20\d{2})\b/g;
    const yearRanges = text.match(yearRangePattern) || [];
    
    for (const range of yearRanges) {
      const normalized = range.replace(/\s+/g, '').toLowerCase();
      if (!seen.has(normalized)) {
        seen.add(normalized);
        entities.push({
          text: range.replace(/\s*[-–—]\s*/, '-'),
          type: 'Entity',
          confidence: 0.95,
          properties: { temporal: true, year_range: true },
          aliases: []
        });
      }
    }

    // ===== PATTERN 5: Titles with Names =====
    // Must have at least first and last name after title
    const titlePattern = /\b(?:Dr|Mr|Mrs|Ms|Prof|Sir|Dame)\.\s+[A-Z][a-z]+\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,3}\b/g;
    const titled = text.match(titlePattern) || [];
    
    for (const name of titled) {
      const cleaned = this.normalizeEntityText(name);
      const normalized = cleaned.toLowerCase();
      if (!seen.has(normalized) && this.isValidTitle(cleaned)) {
        seen.add(normalized);
        entities.push({
          text: cleaned,
          type: 'Entity',
          confidence: 0.92,
          properties: { has_title: true },
          aliases: []
        });
      }
    }

    // ===== PATTERN 6: Organizations with Legal Suffixes =====
    // Must be at least 2 words + suffix
    const orgPattern = /\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+)+\s+(?:Inc\.|LLC|Corp\.|Ltd\.|Co\.|Corporation|Company)\b/g;
    const orgs = text.match(orgPattern) || [];
    
    for (const org of orgs) {
      const cleaned = this.normalizeEntityText(org);
      const normalized = cleaned.toLowerCase();
      if (!seen.has(normalized)) {
        seen.add(normalized);
        entities.push({
          text: cleaned,
          type: 'Entity',
          confidence: 0.93,
          properties: { organization: true },
          aliases: []
        });
      }
    }

    // ===== PATTERN 7: Universities/Institutions (must end with keyword) =====
    const institutionPattern = /\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,4}\s+(?:University|Institute|College|Academy)\b/g;
    const institutions = text.match(institutionPattern) || [];
    
    for (const inst of institutions) {
      const cleaned = this.normalizeEntityText(inst);
      const normalized = cleaned.toLowerCase();
      if (!seen.has(normalized)) {
        seen.add(normalized);
        entities.push({
          text: cleaned,
          type: 'Entity',
          confidence: 0.94,
          properties: { institution: true },
          aliases: []
        });
      }
    }

    // ===== PATTERN 8: Nationalities (EXPLICIT list only) =====
    const nationalityPattern = /\b(?:American|British|English|Scottish|Welsh|Irish|Japanese|Chinese|Russian|German|French|Italian|Spanish|Portuguese|Dutch|Belgian|Swiss|Austrian|Greek|Turkish|Korean|Indian|Pakistani|Bangladeshi|Australian|Canadian|Mexican|Brazilian|Argentine|South\s+Korean|South\s+African|New\s+Zealand)\b/g;
    const nationalities = text.match(nationalityPattern) || [];
    
    for (const nat of nationalities) {
      const cleaned = this.normalizeEntityText(nat);
      const normalized = cleaned.toLowerCase();
      if (!seen.has(normalized)) {
        seen.add(normalized);
        entities.push({
          text: cleaned,
          type: 'Entity',
          confidence: 0.96,
          properties: { nationality: true },
          aliases: []
        });
      }
    }

    // ===== PATTERN 9: Quoted Titles =====
    const quotedPattern = /"([A-Z][^"]{2,60})"/g;
    let quotedMatch;
    while ((quotedMatch = quotedPattern.exec(text)) !== null) {
      const title = quotedMatch[1]!;
      const cleaned = this.normalizeEntityText(title);
      const normalized = cleaned.toLowerCase();
      if (!seen.has(normalized) && this.isValidTitle(cleaned)) {
        seen.add(normalized);
        entities.push({
          text: cleaned,
          type: 'Entity',
          confidence: 0.88,
          properties: { quoted_title: true },
          aliases: []
        });
      }
    }

    return entities;
  }

  /**
   * PRE-FILTER: Remove obvious junk before deduplication
   */
  private preFilter(entities: ExtractedEntity[]): ExtractedEntity[] {
    return entities.filter(entity => {
      const original = entity.text.trim();
      const text = this.normalizeEntityText(original);
      const normalized = text.toLowerCase();
      const words = text.split(/\s+/);
      // Rule 0: If normalization removed the text, skip
      if (text.length === 0) return false;
      // Rule 1: Must be at least 2 chars
      if (text.length < 2) return false;
      
      // Rule 2: Skip stopwords
      if (this.STOPWORDS.has(normalized)) return false;
      const firstWord = words[0]!.toLowerCase();
      if (this.GENERIC_TERMS.has(firstWord) && words.length <= 2) return false;
      // Rule 2b: Skip if last word is a generic term (e.g., "London High Commission") for short phrases
      const lastWord = words[words.length - 1]!.toLowerCase();
      if (this.GENERIC_TERMS.has(lastWord) && words.length <= 4) return false;
      // Rule 3: Skip generic standalone terms
      if (this.GENERIC_TERMS.has(normalized) && !text.includes(' ')) return false;
      
      // Rule 4: Skip fragment indicators when standalone
      if (this.FRAGMENT_INDICATORS.has(normalized)) return false;
      
      // Rule 5: Skip if starts with lowercase (sentence fragment)
      if (/^[a-z]/.test(text)) return false;
      
      // Rule 6: Skip if ends with common fragment suffixes alone
      if (/\s+(?:co|inc)$/i.test(text) && words.length < 3) return false;
      
      // Rule 7: Skip if too long (likely a sentence)
      if (text.length > 60) return false;
      
      // Rule 8: Skip if too many words (likely a phrase)
      const wordCount = words.length;
      if (wordCount > 7) return false;
      
      // Rule 9: Skip if contains mostly lowercase words
      const capitalizedWords = words.filter(w => /^[A-Z]/.test(w)).length;
      if (words.length > 1 && capitalizedWords / words.length < 0.5) return false;
      
      // Replace entity text with normalized one for downstream
      entity.text = text;
      return true;
    });
  }

  /**
   * DEDUPLICATE AND VALIDATE
   */
  private deduplicateAndValidate(entities: ExtractedEntity[]): ExtractedEntity[] {
    const entityMap = new Map<string, ExtractedEntity>();
    
    for (const entity of entities) {
      const normalized = entity.text.toLowerCase().trim();
      
      // Skip if invalid
      if (!this.isValidEntity(entity)) continue;
      
      if (!entityMap.has(normalized)) {
        entityMap.set(normalized, entity);
      } else {
        // Keep entity with higher confidence
        const existing = entityMap.get(normalized)!;
        if ((entity.confidence || 0) > (existing.confidence || 0)) {
          entityMap.set(normalized, entity);
        }
        
        // Merge properties
        if (entity.properties) {
          existing.properties = { ...existing.properties, ...entity.properties };
        }
      }
    }
    
    return Array.from(entityMap.values());
  }

  
  private finalQualityCheck(entities: ExtractedEntity[]): ExtractedEntity[] {
    return entities
      .filter(entity => {
        // Remove if confidence too low
        if ((entity.confidence || 0) < 0.5) return false;
        
        // Remove if contains suspicious patterns
        if (this.containsSuspiciousPattern(entity.text)) return false;
        
        return true;
      })
      .sort((a, b) => (b.confidence || 0) - (a.confidence || 0));
  }

 private isValidProperNoun(text: string): boolean {
  // Must start with capital
  if (!/^[A-Z]/.test(text)) return false;
  
  const normalized = text.toLowerCase();
  const words = text.split(/\s+/);
  
  const firstWord = words[0]!.toLowerCase();
  if (this.GENERIC_TERMS.has(firstWord)) return false;
  
  if (words.every(w => this.STOPWORDS.has(w.toLowerCase()))) return false;
  
  if (/\s+(?:co|inc|corp|but|and|the|was|were|is|are|of|to|from)$/i.test(text)) return false;
  
  if (words.length === 1 && (this.GENERIC_TERMS.has(normalized) || this.STOPWORDS.has(normalized))) {
    return false;
  }
  
  
  if (words.length > 1 && /\b(?:of|to|from|for|with|in|on|at)\b/i.test(text)) {
    if (!/\b(?:University|Institute|College)\s+of\b/i.test(text)) {
      return false;
    }
  }
  
  return true;
}


  private isValidAcronym(text: string): boolean {
    // Skip single letters
    if (text.length < 2) return false;
    
    // Skip if it's a stopword
    if (this.STOPWORDS.has(text.toLowerCase())) return false;
    
    // Skip overly long acronyms
    if (text.length > 6) return false;
    
    return true;
  }

  private isValidTitle(text: string): boolean {
    // Skip if too short
    if (text.length < 3) return false;
    
    // Skip if starts with stopword
    const firstWord = text.split(/\s+/)[0]!.toLowerCase();
    if (this.STOPWORDS.has(firstWord)) return false;
    
    return true;
  }

  private isValidEntity(entity: ExtractedEntity): boolean {
    const text = entity.text.trim();
    const normalized = text.toLowerCase();
    
    // Must not be stopword
    if (this.STOPWORDS.has(normalized)) return false;
    
    // Must not be generic term (unless multi-word)
    if (this.GENERIC_TERMS.has(normalized) && !text.includes(' ')) return false;
    
    // Must not be fragment indicator
    if (this.FRAGMENT_INDICATORS.has(normalized)) return false;
    
    return true;
  }

  private containsSuspiciousPattern(text: string): boolean {
    // Contains obvious sentence indicators
    if (/\b(?:however|therefore|moreover|furthermore)\b/i.test(text)) return true;
    
    // Contains verbs in middle (likely sentence fragment)
    if (text.split(/\s+/).length > 3 && /\s+(?:was|were|is|are|has|have|had)\s+/i.test(text)) return true;
    
    // Ends with incomplete markers
    if (/(?:to|and|or|but|with|from|by)$/i.test(text)) return true;
    
    return false;
  }

  private calculateConfidence(text: string, type: string): number {
    let confidence = 0.85; // Base confidence
    
    // Boost for multi-word entities
    const wordCount = text.split(/\s+/).length;
    if (wordCount >= 2) confidence += 0.05;
    if (wordCount >= 3) confidence += 0.03;
    
  
    if (/^[A-Z][a-z]+(?:\s+[A-Z][a-z]+)+$/.test(text)) confidence += 0.05;
    
    
    if (/\d/.test(text) && type === 'proper_noun') confidence -= 0.10;
    
   
    return Math.min(confidence, 0.98);
  }


  
  async extract(text: string): Promise<ExtractedEntity[]> {
    return this.extractWithProperties(text);
  }

  async extractBatch(texts: string[]): Promise<ExtractedEntity[][]> {
    const results: ExtractedEntity[][] = [];
    for (const text of texts) {
      results.push(await this.extractWithProperties(text));
    }
    return results;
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
