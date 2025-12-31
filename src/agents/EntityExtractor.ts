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

  constructor(apiKeys: string | string[], schema: Schema) {
    const keyArray = typeof apiKeys === 'string' ? [apiKeys] : apiKeys;
    this.llm = new GroqLLM(keyArray, 'llama-3.1-8b-instant');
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
        confidence: e.confidence || 0.8,
        aliases: e.aliases || []
      }));

    } catch (error) {
      console.error('Entity extraction error:', error);
      return [];
    }
  }

  async extractWithProperties(text: string): Promise<ExtractedEntity[]> {
    const systemPrompt = this.getPropertyExtractionPrompt();
    
    try {
      const response = await this.llm.chat([
        {
          role: 'system',
          content: systemPrompt
        },
        {
          role: 'user',
          content: `Extract entities with ALL their properties from this text:\n\n${text}\n\nReturn JSON array only.`
        }
      ]);

      const content: string = response.content || '[]';
      const cleanContent = this.cleanJsonResponse(content);
      let entities = this.repairJsonArray(cleanContent);
      entities = this.filterInvalidEntities(entities);
      const validTypes = new Set(this.schema.entityTypes.map(et => et.name));
      const validEntities = entities.filter(e => validTypes.has(e.type));

      return this.deduplicateEntities(validEntities);

    } catch (error) {
      console.error('Property extraction error:', error);
      return [];
    }
  }

  private getPropertyExtractionPrompt(): string {
    return `You are an expert entity extraction system. Extract entities with ALL their properties.

**EXTRACTION CONSTRAINTS:**
1. Extract entities as NOUN PHRASES only (no verbs, adjectives alone)
2. Merge different names for same entity into "aliases" field
3. Extract ALL dates and years as separate entities (e.g., "2007", "1992", "1969-1974")
4. Extract full names (e.g., "Lee Hazlewood" not just "Hazlewood")
5. Extract titles of works (books, songs, films)
6. DO NOT extract: generic words like "writer", "singer", "film", "director"
7. Extract ALL properties: nationality, occupation, birth year, death year, location


Input: "Who wrote These Boots Are Made for Walkin' and died in 2007?"
Output:
[
  {
    "text": "These Boots Are Made for Walkin'",
    "type": "Entity",
    "aliases": [],
    "properties": {"type": "song"},
    "confidence": 0.95
  },
  {
    "text": "2007",
    "type": "Entity",
    "aliases": [],
    "properties": {"temporal": true, "death_year": true},
    "confidence": 0.98
  }
]


**OUTPUT FORMAT:**
[
  {
    "text": "Ed Wood",
    "type": "Entity",
    "aliases": ["Edward D. Wood Jr.", "Eddie Wood"],
    "properties": {
      "nationality": "American",
      "occupation": "filmmaker",
      "birth_year": "1924"
    },
    "confidence": 0.95
  },
  {
    "text": "Richard Nixon",
    "type": "Entity",
    "aliases": ["Nixon"],
    "properties": {
      "role": "President",
      "presidency": "1969-1974"
    },
    "confidence": 0.98
  }
]

**EXAMPLES:**

Input: "Scott Derrickson is an American director. Ed Wood (Edward D. Wood Jr.) was an American filmmaker."
Output:
[
  {
    "text": "Scott Derrickson",
    "type": "Entity",
    "aliases": [],
    "properties": {"nationality": "American", "occupation": "director"},
    "confidence": 0.98
  },
  {
    "text": "Ed Wood",
    "type": "Entity",
    "aliases": ["Edward D. Wood Jr."],
    "properties": {"nationality": "American", "occupation": "filmmaker"},
    "confidence": 0.98
  }
]

Input: "Richard Nixon served as President from 1969-1974. Nixon resigned in August 1974."
Output:
[
  {
    "text": "Richard Nixon",
    "type": "Entity",
    "aliases": ["Nixon"],
    "properties": {
      "role": "President",
      "presidency": "1969-1974",
      "resignation_date": "August 1974"
    },
    "confidence": 0.98
  }
]

Return ONLY the JSON array, no extra text.`;
  }
private filterInvalidEntities(entities: ExtractedEntity[]): ExtractedEntity[] {
  const filtered: ExtractedEntity[] = [];
  
  // Stopwords and invalid patterns
  const stopwords = new Set([
    'the', 'a', 'an', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for',
    'of', 'with', 'from', 'by', 'about', 'as', 'into', 'through',
    'was', 'were', 'is', 'are', 'been', 'be', 'being', 'have', 'has', 'had',
    'what', 'which', 'who', 'when', 'where', 'why', 'how',
    'unknown', 'none', 'n/a'
  ]);
  
  // Regex patterns for dates to EXCLUDE (we only want years)
  const partialDatePattern = /^(january|february|march|april|may|june|july|august|september|october|november|december)\s+\d{1,2}$/i;
  const fullDatePattern = /^(january|february|march|april|may|june|july|august|september|october|november|december)\s+\d{1,2},?\s+\d{4}$/i;
  const monthOnlyPattern = /^(january|february|march|april|may|june|july|august|september|october|november|december)$/i;
  
  // Valid year pattern (4-digit years only)
  const yearPattern = /^\d{4}$/;
  const yearRangePattern = /^\d{4}-\d{4}$/;
  
  for (const entity of entities) {
    const text = entity.text.toLowerCase().trim();
    
    // RULE 1: Skip stopwords
    if (stopwords.has(text)) {
      console.log(`   ⏭️  Filtered stopword: "${entity.text}"`);
      continue;
    }
    
    // RULE 2: Skip partial dates (e.g., "January 3", "August 25")
    if (partialDatePattern.test(text)) {
      console.log(`   ⏭️  Filtered partial date: "${entity.text}"`);
      continue;
    }
    
    // RULE 3: Skip full dates - extract ONLY the year
    if (fullDatePattern.test(text)) {
      const yearMatch = text.match(/\d{4}/);
      if (yearMatch) {
        const year = yearMatch[0];
        // Check if year already exists
        if (!filtered.some(e => e.text === year)) {
          console.log(`   🔄 Converted "${entity.text}" → "${year}"`);
         // AFTER (correct)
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
    
    // RULE 4: Skip month-only dates
    if (monthOnlyPattern.test(text)) {
      console.log(`   ⏭️  Filtered month-only: "${entity.text}"`);
      continue;
    }
    
    // RULE 5: Keep valid years and year ranges
    if (yearPattern.test(text) || yearRangePattern.test(text)) {
      filtered.push(entity);
      continue;
    }
    
    // RULE 6: Skip very short entities (length < 2) unless they're valid acronyms
    if (text.length < 2) {
      console.log(`   ⏭️  Filtered too short: "${entity.text}"`);
      continue;
    }
    
    // RULE 7: Skip entities that are just numbers (but not years)
    if (/^\d+$/.test(text) && text.length !== 4) {
      console.log(`   ⏭️  Filtered non-year number: "${entity.text}"`);
      continue;
    }
    
    // RULE 8: Keep everything else
    filtered.push(entity);
  }
  
  return filtered;
}

  private deduplicateEntities(entities: ExtractedEntity[]): ExtractedEntity[] {
  // STEP 1: Filter stopwords and junk BEFORE deduplication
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
    
    // Remove stopwords
    if (stopwords.has(text)) return false;
    
    // Remove single letters
    if (text.length === 1) return false;
    
    // Remove pure single/double digit numbers (but keep years and longer numbers)
    if (/^\d{1,2}$/.test(text)) return false;
    
    // Keep valid entities
    return true;
  });

  // STEP 2: Deduplicate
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
  
  // STEP 3: Merge aliases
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
  
  // STEP 4: Return ALL entities (removed the .slice(0, 30) limit)
  return Array.from(seen.values());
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
          repaired = repaired.substring(0, lastCompleteClose + 1);
        }
      }
      
      if (!repaired.endsWith(']')) {
        repaired += ']';
      }
      
      try {
        const parsed = JSON.parse(repaired);
        console.log(`✓ Repaired! Recovered ${parsed.length} entities`);
        return parsed;
      } catch (e2) {
        console.error('✗ Could not repair JSON');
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

  private getSystemPrompt(): string {
    const domain = this.schema.domain;
    const entityTypes = this.schema.entityTypes
      .map(et => `- ${et.name}${et.requiredProps ? ` (required: ${et.requiredProps.join(', ')})` : ''}`)
      .join('\n');

    const extractionInstructions = this.getDomainSpecificInstructions(domain);

    let prompt = `You are an expert entity extraction system for the ${domain} domain.

Extract entities based on the following types:

${entityTypes}

${extractionInstructions}

**EXTRACTION CONSTRAINTS:**
1. Extract entities as NOUN PHRASES only (no verbs, adjectives alone)
2. Merge different names for same entity into "aliases" field
3. Extract date ranges as single entities (e.g., "1969-1974")
4. For dates, include context (e.g., "presidency: 1969-1974" not just "1969")

**Output Format:**
Return a JSON array of entities (max 20):
[
  {
    "text": "entity name",
    "type": "EntityType",
    "aliases": ["alternate name 1", "alternate name 2"],
    "properties": {},
    "confidence": 0.95
  }
]

Return ONLY valid JSON array, no markdown, no extra text.`;

    return prompt;
  }

  private getDomainSpecificInstructions(domain: string): string {
    const instructionMap: Record<string, string> = {
      bc5cdr: `**Extraction Rules for BC5CDR:**
1. Extract ALL chemicals (drugs, compounds, elements) as noun phrases
2. Extract ALL diseases (medical conditions, symptoms, disorders) as noun phrases
3. Use type "Chemical" for chemicals, "Disease" for diseases
4. Include meshId if mentioned (e.g., "MESH:D001241" for Aspirin)
5. Extract multi-word terms: "gastric bleeding", "breast cancer", "myocardial infarction"
6. Merge drug name variations into aliases (e.g., "aspirin", "ASA", "acetylsalicylic acid")

**Examples:**
Input: "Aspirin-induced gastric bleeding was observed."
Output:
[
  {"text": "Aspirin", "type": "Chemical", "aliases": [], "confidence": 0.95},
  {"text": "gastric bleeding", "type": "Disease", "aliases": [], "confidence": 0.92}
]`,

      medical: `**Extraction Rules for Medical Domain:**
1. Extract genes, proteins, drugs, diseases as noun phrases
2. Use exact types from schema: ${this.schema.entityTypes.map(et => et.name).join(', ')}
3. Include properties like mutations, dosage, severity if mentioned
4. Merge gene/protein name variations into aliases`,

 hotpotqa: `**EXTRACT THESE ENTITIES (PRIORITY ORDER):**

1. **PEOPLE** - Full names only
   - ✅ "Scott Derrickson", "Ed Wood", "Shirley Temple", "Peter Schmeichel"
   - ❌ NOT: "Scott", "Ed", "Peter" (partial names)

2. **ORGANIZATIONS** - Complete names
   - ✅ "Manchester United", "CBS", "ABC", "NBC", "Wu-Tang Clan", "S.M. Entertainment"
   - ✅ "Virginia Commonwealth University", "Yale Child Study Center"
   - ❌ NOT: "Manchester", "Virginia" (incomplete)

3. **LOCATIONS** - Cities, countries, places
   - ✅ "New York City", "Brooklyn", "Hollywood", "Los Angeles", "Greenwich Village"
   - ✅ "United States", "Japan", "Michigan", "Arkansas", "Algiers"
   - ✅ "Pulaski County", "Big Stone County"
   - ❌ NOT: "the United States", "in Brooklyn" (with articles/prepositions)

4. **YEARS ONLY** - 4-digit years or year ranges
   - ✅ "1966", "1992", "2014", "1924-1978", "1969-1974"
   - ❌ NOT: "January 3", "August 25", "February 10, 2014", "April 23, 1928"
   - ❌ NOT: "October", "August" (months alone)

5. **NATIONALITIES** - When explicitly mentioned
   - ✅ "American", "Japanese", "British", "Canadian", "Italian", "Russian", "South Korean"
   - ✅ "Bangladeshi-British", "Ecuadorian", "Indonesian"

6. **WORKS** - Movies, books, songs, albums
   - ✅ "Doctor Strange", "Kiss and Tell", "Ed Wood", "Sinister"
   - ✅ "Maggie's American Dream", "Super Hero", "Lucifer"
   - ✅ "I'll Be There for You/You're All I Need to Get By"

7. **EVENTS** - Named historical events
   - ✅ "World War II", "Russian Civil War", "Battle of Adwa"
   - ❌ NOT: "war", "battle" (generic)

**STRICT RULES:**

- Extract FULL entity names, not fragments
- For dates, extract ONLY the year (4 digits)
- Include company suffixes: "Def Jam Recordings", "Tyndale House Publishing"
- Extract band names completely: "Buck-Tick", "Screaming Trees", "Beat Happening"
- Maximum 25 entities per document

**DO NOT EXTRACT:**
- Articles: "the", "a", "an"
- Question words: "what", "which", "who", "when", "where", "why", "how"
- Verbs: "was", "were", "is", "are", "directed", "wrote", "starred"
- Generic terms: "unknown", "none", "N/A"
- Job titles alone: "President", "Director", "Professor" (unless part of full title)
- Prepositions: "in", "at", "on", "from", "to"
- Partial dates with months

**COMPREHENSIVE EXAMPLES:**

Example 1:
Input: "Shirley Temple was born April 23, 1928 in Hollywood, California. She died February 10, 2014. She was an American actress."
Extract:
- "Shirley Temple" (person)
- "1928" (year)
- "Hollywood" (location)
- "California" (location)
- "2014" (year)
- "American" (nationality)

DON'T Extract: "April 23", "February 10", "actress", "was"

---

Example 2:
Input: "Method Man was born in 1971. He is American and is part of Wu-Tang Clan and Redman duo."
Extract:
- "Method Man" (person)
- "1971" (year)
- "American" (nationality)
- "Wu-Tang Clan" (organization)
- "Redman" (person/organization)

DON'T Extract: "was", "is", "part"

---

Example 3:
Input: "CBS and ABC aired Meet Corliss Archer from January 7, 1943 to September 30, 1956. NBC also broadcast it."
Extract:
- "CBS" (organization)
- "ABC" (organization)
- "Meet Corliss Archer" (work)
- "1943" (year from date)
- "1956" (year from date)
- "NBC" (organization)

DON'T Extract: "January 7", "September 30", "aired", "broadcast"

---

Example 4:
Input: "Scott Derrickson directed Doctor Strange in 2016. He also directed Sinister in 2012 and was born in 1966 in Woodson, Arkansas."
Extract:
- "Scott Derrickson" (person)
- "Doctor Strange" (work)
- "2016" (year)
- "Sinister" (work)
- "2012" (year)
- "1966" (year)
- "Woodson, Arkansas" (location)

DON'T Extract: "Scott", "directed", "was born"

---

Example 5:
Input: "S.M. Entertainment formed Shinee on August 28, 2008. YG Entertainment and Big Hit Entertainment are other South Korean companies."
Extract:
- "S.M. Entertainment" (organization)
- "Shinee" (organization)
- "2008" (year)
- "YG Entertainment" (organization)
- "Big Hit Entertainment" (organization)
- "South Korean" (nationality)

DON'T Extract: "August 28", "formed", "other", "companies"

---

Example 6:
Input: "The Russian Civil War ended in October 1922. It involved the Bolsheviks and occurred after World War I."
Extract:
- "Russian Civil War" (event)
- "1922" (year)
- "Bolsheviks" (organization)
- "World War I" (event)

DON'T Extract: "October", "The", "ended", "involved", "occurred", "after"

---

Example 7:
Input: "Esma Sultan was born in 1873 in Istanbul and died in 1899. She was Ottoman and married Küçük Hüseyin Pasha."
Extract:
- "Esma Sultan" (person)
- "1873" (year)
- "Istanbul" (location)
- "1899" (year)
- "Ottoman" (nationality)
- "Küçük Hüseyin Pasha" (person)

DON'T Extract: "was", "born", "died", "married"

---

Example 8:
Input: "Virginia Commonwealth University is located in Richmond. Duke University is in North Carolina. Both are American universities."
Extract:
- "Virginia Commonwealth University" (organization)
- "Richmond" (location)
- "Duke University" (organization)
- "North Carolina" (location)
- "American" (nationality)

DON'T Extract: "Virginia", "Duke", "is", "located", "Both", "universities"

**Remember: Extract complete entity names, years only (no months/days), and focus on proper nouns!**`,




      story: `**Extraction Rules for Story Domain:**
1. Extract characters, locations, events as noun phrases
2. Use types from schema: ${this.schema.entityTypes.map(et => et.name).join(', ')}
3. Include properties like traits, roles, relationships
4. Merge character name variations into aliases`
    };

    return instructionMap[domain] || `**General Extraction Rules:**
1. Extract entities as noun phrases matching the types listed above
2. Be precise and avoid generic terms
3. Include relevant properties when mentioned
4. Merge name variations into aliases field`;
  }

  private getStrictDomainExamples(domain: string): string {
    const exampleMap: Record<string, string> = {
      hotpotqa: `
Input: "Scott Derrickson directed Doctor Strange. Ed Wood was an American filmmaker."
CORRECT output:
[
  {"text": "Scott Derrickson", "type": "Entity", "aliases": [], "confidence": 0.98},
  {"text": "Doctor Strange", "type": "Entity", "aliases": [], "confidence": 0.95},
  {"text": "Ed Wood", "type": "Entity", "aliases": [], "confidence": 0.98}
]

WRONG output (too many):
[
  {"text": "filmmaker", "type": "Entity"},
  {"text": "American", "type": "Entity"},
  {"text": "directed", "type": "Entity"}
]`,

      medical: `
Input: "BRCA1 gene mutations cause breast cancer. Olaparib treats cancer."
CORRECT:
[
  {"text": "BRCA1", "type": "Gene", "aliases": [], "confidence": 0.95},
  {"text": "breast cancer", "type": "Disease", "aliases": [], "confidence": 0.90},
  {"text": "Olaparib", "type": "Drug", "aliases": [], "confidence": 0.92}
]`,

      bc5cdr: `
Input: "Aspirin-induced gastric bleeding was observed."
CORRECT:
[
  {"text": "Aspirin", "type": "Chemical", "aliases": [], "confidence": 0.95},
  {"text": "gastric bleeding", "type": "Disease", "aliases": [], "confidence": 0.92}
]`
    };

    return exampleMap[domain] || `Extract ONLY proper nouns and specific named entities as noun phrases.`;
  }

  private getDomainExamples(domain: string): string {
    const exampleMap: Record<string, string> = {
      medical: `
Example input: "BRCA1 gene mutations cause breast cancer. Olaparib treats cancer."
Example output:
[
  {"text": "BRCA1", "type": "Gene", "aliases": [], "confidence": 0.95},
  {"text": "breast cancer", "type": "Disease", "aliases": [], "confidence": 0.90},
  {"text": "Olaparib", "type": "Drug", "aliases": [], "confidence": 0.92}
]`,

      story: `
Example input: "Harry Potter fought Voldemort at the Forbidden Forest."
Example output:
[
  {"text": "Harry Potter", "type": "Character", "aliases": [], "confidence": 0.98},
  {"text": "Voldemort", "type": "Character", "aliases": ["He-Who-Must-Not-Be-Named"], "confidence": 0.98},
  {"text": "Forbidden Forest", "type": "Location", "aliases": [], "confidence": 0.90}
]`,

      bc5cdr: `
Example input: "Aspirin-induced gastric bleeding was observed."
Example output:
[
  {"text": "Aspirin", "type": "Chemical", "aliases": [], "confidence": 0.95},
  {"text": "gastric bleeding", "type": "Disease", "aliases": [], "confidence": 0.92}
]`,

      legal: `
Example input: "The Supreme Court ruled on Smith v. Jones case."
Example output:
[
  {"text": "Supreme Court", "type": "Court", "aliases": [], "confidence": 0.98},
  {"text": "Smith v. Jones", "type": "Case", "aliases": [], "confidence": 0.95}
]`
    };

    return exampleMap[domain] || `Extract entities as specified above.`;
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
