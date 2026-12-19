import { readFileSync } from 'fs';

export interface WebNLGTriple {
  subject: string;
  predicate: string;
  object: string;
}

export interface WebNLGRecord {
  index: number;
  inputText: string;       // Raw S|P|O string
  targetText: string;      // Natural language sentence
  triples: WebNLGTriple[]; // Parsed triples from input_text
}

export class WebNLGParser {

  /**
   * Parse the WebNLG CSV file and return all records
   */
  static parseFile(filePath: string): WebNLGRecord[] {
    const content = readFileSync(filePath, 'utf-8');
    const lines = content.split('\n');
    const records: WebNLGRecord[] = [];

    // Skip header line
    for (let i = 1; i < lines.length; i++) {
      const line = lines[i];
      if (!line || !line.trim()) continue;

      const record = this.parseLine(line, i - 1);
      if (record) {
        records.push(record);
      }
    }

    return records;
  }

  /**
   * Parse a single CSV line into a WebNLGRecord
   * CSV format: index,prefix,input_text,target_text
   * Handles quoted fields with commas and escaped quotes
   */
  private static parseLine(line: string, fallbackIndex: number): WebNLGRecord | null {
    try {
      const fields = this.parseCSVLine(line);
      if (fields.length < 4) return null;

      const idx = parseInt(fields[0]!);
      // fields[1] is "webNLG" prefix, skip it
      const inputText = fields[2]!.trim();
      const targetText = fields[3]!.trim();

      if (!inputText || !targetText) return null;

      const triples = this.parseTriples(inputText);
      if (triples.length === 0) return null;

      return {
        index: isNaN(idx) ? fallbackIndex : idx,
        inputText,
        targetText,
        triples
      };

    } catch {
      return null;
    }
  }

  /**
   * Parse a CSV line handling quoted fields
   */
  private static parseCSVLine(line: string): string[] {
    const fields: string[] = [];
    let current = '';
    let inQuotes = false;
    let i = 0;

    while (i < line.length) {
      const char = line[i]!;

      if (char === '"') {
        if (inQuotes && i + 1 < line.length && line[i + 1] === '"') {
          // Escaped quote ""
          current += '"';
          i += 2;
          continue;
        }
        inQuotes = !inQuotes;
        i++;
        continue;
      }

      if (char === ',' && !inQuotes) {
        fields.push(current);
        current = '';
        i++;
        continue;
      }

      current += char;
      i++;
    }

    fields.push(current);
    return fields;
  }

  /**
   * Parse the input_text field into Subject | Predicate | Object triples
   * Multi-triple records are separated by ' && '
   * Single triple format: Subject | Predicate | Object
   */
  static parseTriples(inputText: string): WebNLGTriple[] {
    const triples: WebNLGTriple[] = [];
    
    // First split by ' && ' to handle multi-triple records
    // e.g. "S1 | P1 | O1 && S2 | P2 | O2"
    const tripleStrings = inputText.split(' && ');
    
    for (const tripleStr of tripleStrings) {
      const parts = tripleStr.trim().split(' | ');
      
      if (parts.length >= 3) {
        const subject = this.cleanEntityName(parts[0]!);
        const predicate = parts[1]!.trim();
        // Object may contain pipes if it has commas in quotes, join remaining parts
        const object = this.cleanEntityName(parts.slice(2).join(' | '));

        if (subject && predicate && object) {
          triples.push({ subject, predicate, object });
        }
      }
    }

    return triples;
  }

  /**
   * Clean entity names: remove underscores, trailing parens, quotes
   * "Aarhus_Airport" -> "Aarhus Airport"
   * "\"Aarhus, Denmark\"" -> "Aarhus, Denmark"
   */
  static cleanEntityName(raw: string): string {
    let name = raw.trim();
    
    // Remove surrounding quotes
    name = name.replace(/^"+|"+$/g, '');
    
    // Replace underscores with spaces
    name = name.replace(/_/g, ' ');
    
    // Clean parenthetical disambiguators like "(band)" or "(state)"
    // Keep them as they may be useful for matching
    
    return name.trim();
  }

  /**
   * Normalize a predicate name for comparison
   * "cityServed" -> "city_served"
   * "elevationAboveTheSeaLevel" -> "elevation_above_the_sea_level"
   */
  static normalizePredicate(predicate: string): string {
    // Convert camelCase to snake_case
    return predicate
      .replace(/([a-z])([A-Z])/g, '$1_$2')
      .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
      .toLowerCase()
      .replace(/\s+/g, '_')
      .replace(/[^a-z0-9_]/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_|_$/g, '');
  }

  /**
   * Get a deduplicated random sample of records
   * Deduplicates by input_text (same triple may have multiple NL verbalizations)
   * When duplicates exist, keeps a random verbalization
   */
  static getRandomSample(records: WebNLGRecord[], sampleSize: number, seed?: number): WebNLGRecord[] {
    // Group by input_text (deduplicate same triples)
    const byInput = new Map<string, WebNLGRecord[]>();
    for (const record of records) {
      const key = record.inputText;
      if (!byInput.has(key)) {
        byInput.set(key, []);
      }
      byInput.get(key)!.push(record);
    }

    // Pick one record per unique triple
    const uniqueRecords: WebNLGRecord[] = [];
    for (const [, group] of byInput) {
      // Pick a random one from the group
      const idx = Math.floor(Math.random() * group.length);
      uniqueRecords.push(group[idx]!);
    }

    // Shuffle and take sample
    const shuffled = this.shuffleArray(uniqueRecords, seed);
    return shuffled.slice(0, Math.min(sampleSize, shuffled.length));
  }

  /**
   * Simple seeded shuffle (Fisher-Yates)
   */
  private static shuffleArray<T>(array: T[], seed?: number): T[] {
    const arr = [...array];
    let rng = seed ?? Date.now();
    
    const nextRandom = () => {
      rng = (rng * 1664525 + 1013904223) % 4294967296;
      return rng / 4294967296;
    };

    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(nextRandom() * (i + 1));
      [arr[i], arr[j]] = [arr[j]!, arr[i]!];
    }
    return arr;
  }

  /**
   * Get domain diversity stats for a set of records
   */
  static getDomainStats(records: WebNLGRecord[]): Record<string, number> {
    const predicateCounts: Record<string, number> = {};
    for (const record of records) {
      for (const triple of record.triples) {
        const normalized = this.normalizePredicate(triple.predicate);
        predicateCounts[normalized] = (predicateCounts[normalized] || 0) + 1;
      }
    }
    return predicateCounts;
  }
}
