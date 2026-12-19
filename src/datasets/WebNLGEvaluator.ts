import type { WebNLGTriple, WebNLGRecord } from './WebNLGParser.js';
import { WebNLGParser } from './WebNLGParser.js';
import { pipeline, type FeatureExtractionPipeline } from '@xenova/transformers';

export interface WebNLGEvaluationMetrics {
  precision: number;
  recall: number;
  f1: number;
  truePositives: number;
  falsePositives: number;
  falseNegatives: number;
}

export interface SemanticEvaluationResult {
  strictTripleMetrics: WebNLGEvaluationMetrics;
  semanticTripleMetrics: WebNLGEvaluationMetrics;
  entityMetrics: WebNLGEvaluationMetrics;
  recordsProcessed: number;
  totalGoldTriples: number;
  totalExtractedTriples: number;
  totalTime: number;
  semanticThreshold: number;
  perRecordResults: Array<{
    index: number;
    goldTriples: WebNLGTriple[];
    strictMatched: number;
    semanticMatched: number;
    totalExtracted: number;
  }>;
}

export interface WebNLGEvaluationResult {
  tripleMetrics: WebNLGEvaluationMetrics;
  entityMetrics: WebNLGEvaluationMetrics;
  recordsProcessed: number;
  totalGoldTriples: number;
  totalExtractedTriples: number;
  totalTime: number;
  perRecordResults: Array<{
    index: number;
    goldTriples: WebNLGTriple[];
    matchedTriples: number;
    totalExtracted: number;
  }>;
}

export interface ExtractedTriple {
  subject: string;
  predicate: string;
  object: string;
}

/**
 * Semantic Predicate Matcher
 * Uses sentence-transformer embeddings to compare predicate meanings
 * via cosine similarity instead of rigid string matching.
 */
export class SemanticPredicateMatcher {
  private embedder: FeatureExtractionPipeline | null = null;
  private cache: Map<string, number[]> = new Map();

  async initialize(): Promise<void> {
    if (this.embedder) return;
    console.log('   Loading embedding model (Xenova/all-MiniLM-L6-v2)...');
    this.embedder = await pipeline('feature-extraction', 'Xenova/all-MiniLM-L6-v2');
    console.log('   ✅ Embedding model loaded!');
  }

  /**
   * Embed a predicate string, expanding underscores/camelCase to natural language
   */
  async embed(predicate: string): Promise<number[]> {
    const normalized = this.humanize(predicate);
    if (this.cache.has(normalized)) return this.cache.get(normalized)!;

    if (!this.embedder) await this.initialize();
    const output = await this.embedder!(normalized, { pooling: 'mean', normalize: true });
    const vec = Array.from(output.data as Float32Array);
    this.cache.set(normalized, vec);
    return vec;
  }

  /**
   * Convert predicate identifiers to human-readable phrases
   * e.g. "associatedBand" → "associated band", "birth_place" → "birth place"
   */
  private humanize(pred: string): string {
    return pred
      .replace(/_/g, ' ')
      .replace(/([a-z])([A-Z])/g, '$1 $2')   // camelCase → words
      .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
      .toLowerCase()
      .trim();
  }

  /**
   * Compute cosine similarity between two predicate embeddings
   */
  async similarity(pred1: string, pred2: string): Promise<number> {
    const [vecA, vecB] = await Promise.all([this.embed(pred1), this.embed(pred2)]);
    if (vecA.length !== vecB.length) return 0;

    let dot = 0, normA = 0, normB = 0;
    for (let i = 0; i < vecA.length; i++) {
      const a = vecA[i]!, b = vecB[i]!;
      dot += a * b;
      normA += a * a;
      normB += b * b;
    }
    if (normA === 0 || normB === 0) return 0;
    return dot / (Math.sqrt(normA) * Math.sqrt(normB));
  }
}

export class WebNLGEvaluator {

  /**
   * Compare extracted triples against gold standard triples
   * Uses fuzzy matching on subject/object names
   */
  static evaluate(
    records: WebNLGRecord[],
    extractedTriplesPerRecord: Map<number, ExtractedTriple[]>
  ): WebNLGEvaluationResult {
    let tripleTP = 0, tripleFP = 0, tripleFN = 0;
    let entityTP = 0, entityFP = 0, entityFN = 0;

    const perRecordResults: WebNLGEvaluationResult['perRecordResults'] = [];

    for (const record of records) {
      const goldTriples = record.triples;
      const extracted = extractedTriplesPerRecord.get(record.index) || [];

      // --- Triple-level evaluation ---
      const matchedGold = new Set<number>();
      const matchedExtracted = new Set<number>();

      for (let gi = 0; gi < goldTriples.length; gi++) {
        const gold = goldTriples[gi]!;
        for (let ei = 0; ei < extracted.length; ei++) {
          if (matchedExtracted.has(ei)) continue;

          const ext = extracted[ei]!;
          if (this.triplesMatch(gold, ext)) {
            matchedGold.add(gi);
            matchedExtracted.add(ei);
            tripleTP++;
            break;
          }
        }
      }

      tripleFN += goldTriples.length - matchedGold.size;
      tripleFP += extracted.length - matchedExtracted.size;

      // --- Entity-level evaluation ---
      const goldEntities = new Set<string>();
      for (const triple of goldTriples) {
        goldEntities.add(this.normalizeEntity(triple.subject));
        goldEntities.add(this.normalizeEntity(triple.object));
      }

      const extractedEntities = new Set<string>();
      for (const triple of extracted) {
        extractedEntities.add(this.normalizeEntity(triple.subject));
        extractedEntities.add(this.normalizeEntity(triple.object));
      }

      for (const goldEntity of goldEntities) {
        if (this.entityExistsInSet(goldEntity, extractedEntities)) {
          entityTP++;
        } else {
          entityFN++;
        }
      }

      for (const extractedEntity of extractedEntities) {
        if (!this.entityExistsInSet(extractedEntity, goldEntities)) {
          entityFP++;
        }
      }

      perRecordResults.push({
        index: record.index,
        goldTriples,
        matchedTriples: matchedGold.size,
        totalExtracted: extracted.length
      });
    }

    return {
      tripleMetrics: this.calculateMetrics(tripleTP, tripleFP, tripleFN),
      entityMetrics: this.calculateMetrics(entityTP, entityFP, entityFN),
      recordsProcessed: records.length,
      totalGoldTriples: records.reduce((sum, r) => sum + r.triples.length, 0),
      totalExtractedTriples: Array.from(extractedTriplesPerRecord.values()).reduce((sum, t) => sum + t.length, 0),
      totalTime: 0,
      perRecordResults
    };
  }

  /**
   * Evaluate with BOTH strict string-matching AND semantic similarity.
   * Uses cosine similarity on predicate embeddings to catch paraphrase matches.
   * Requires async because embedding model needs to load.
   */
  static async evaluateWithSemantics(
    records: WebNLGRecord[],
    extractedTriplesPerRecord: Map<number, ExtractedTriple[]>,
    semanticThreshold: number = 0.75
  ): Promise<SemanticEvaluationResult> {
    const matcher = new SemanticPredicateMatcher();
    await matcher.initialize();

    let strictTP = 0, strictFP = 0, strictFN = 0;
    let semTP = 0, semFP = 0, semFN = 0;
    let entityTP = 0, entityFP = 0, entityFN = 0;

    const perRecordResults: SemanticEvaluationResult['perRecordResults'] = [];

    for (let ri = 0; ri < records.length; ri++) {
      const record = records[ri]!;
      const goldTriples = record.triples;
      const extracted = extractedTriplesPerRecord.get(record.index) || [];

      if (ri % 10 === 0) {
        process.stdout.write(`\r   Evaluating ${ri + 1}/${records.length}...`);
      }

      // --- Strict triple matching (existing logic) ---
      const strictMatchedGold = new Set<number>();
      const strictMatchedExt = new Set<number>();
      for (let gi = 0; gi < goldTriples.length; gi++) {
        for (let ei = 0; ei < extracted.length; ei++) {
          if (strictMatchedExt.has(ei)) continue;
          if (this.triplesMatch(goldTriples[gi]!, extracted[ei]!)) {
            strictMatchedGold.add(gi);
            strictMatchedExt.add(ei);
            strictTP++;
            break;
          }
        }
      }
      strictFN += goldTriples.length - strictMatchedGold.size;
      strictFP += extracted.length - strictMatchedExt.size;

      // --- Semantic triple matching ---
      const semMatchedGold = new Set<number>();
      const semMatchedExt = new Set<number>();
      for (let gi = 0; gi < goldTriples.length; gi++) {
        const gold = goldTriples[gi]!;
        for (let ei = 0; ei < extracted.length; ei++) {
          if (semMatchedExt.has(ei)) continue;
          const ext = extracted[ei]!;

          // Subject + Object must still fuzzy-match (entities must be correct)
          if (!this.entitiesMatch(gold.subject, ext.subject)) continue;
          if (!this.entitiesMatch(gold.object, ext.object)) continue;

          // Predicate: try strict first, then semantic
          const goldPred = WebNLGParser.normalizePredicate(gold.predicate);
          const extPred = this.normalizePredicate(ext.predicate);

          let predicateMatch = false;

          // Check strict match first (free, no embedding needed)
          if (goldPred === extPred) {
            predicateMatch = true;
          } else if (this.predicatesMappable(goldPred, extPred)) {
            predicateMatch = true;
          } else if (goldPred.includes(extPred) || extPred.includes(goldPred)) {
            predicateMatch = true;
          }

          // If strict fails, try semantic similarity
          if (!predicateMatch) {
            const sim = await matcher.similarity(gold.predicate, ext.predicate);
            if (sim >= semanticThreshold) {
              predicateMatch = true;
            }
          }

          if (predicateMatch) {
            semMatchedGold.add(gi);
            semMatchedExt.add(ei);
            semTP++;
            break;
          }
        }
      }
      semFN += goldTriples.length - semMatchedGold.size;
      semFP += extracted.length - semMatchedExt.size;

      // --- Entity-level evaluation (same as before) ---
      const goldEntities = new Set<string>();
      for (const t of goldTriples) {
        goldEntities.add(this.normalizeEntity(t.subject));
        goldEntities.add(this.normalizeEntity(t.object));
      }
      const extractedEntities = new Set<string>();
      for (const t of extracted) {
        extractedEntities.add(this.normalizeEntity(t.subject));
        extractedEntities.add(this.normalizeEntity(t.object));
      }
      for (const ge of goldEntities) {
        if (this.entityExistsInSet(ge, extractedEntities)) entityTP++;
        else entityFN++;
      }
      for (const ee of extractedEntities) {
        if (!this.entityExistsInSet(ee, goldEntities)) entityFP++;
      }

      perRecordResults.push({
        index: record.index,
        goldTriples,
        strictMatched: strictMatchedGold.size,
        semanticMatched: semMatchedGold.size,
        totalExtracted: extracted.length
      });
    }

    console.log(`\r   Evaluated ${records.length}/${records.length} records.`);

    return {
      strictTripleMetrics: this.calculateMetrics(strictTP, strictFP, strictFN),
      semanticTripleMetrics: this.calculateMetrics(semTP, semFP, semFN),
      entityMetrics: this.calculateMetrics(entityTP, entityFP, entityFN),
      recordsProcessed: records.length,
      totalGoldTriples: records.reduce((sum, r) => sum + r.triples.length, 0),
      totalExtractedTriples: Array.from(extractedTriplesPerRecord.values()).reduce((sum, t) => sum + t.length, 0),
      totalTime: 0,
      semanticThreshold,
      perRecordResults
    };
  }

  /**
   * Check if two triples match using fuzzy matching
   * Matches subject, object (fuzzy) and predicate (normalized)
   */
  static triplesMatch(gold: WebNLGTriple, extracted: ExtractedTriple): boolean {
    const subjectMatch = this.entitiesMatch(gold.subject, extracted.subject);
    const objectMatch = this.entitiesMatch(gold.object, extracted.object);

    if (!subjectMatch || !objectMatch) return false;

    // Predicate matching: normalize both and compare
    const goldPred = WebNLGParser.normalizePredicate(gold.predicate);
    const extPred = this.normalizePredicate(extracted.predicate);

    // Exact match
    if (goldPred === extPred) return true;

    // Check common mappings
    if (this.predicatesMappable(goldPred, extPred)) return true;

    // Substring match (e.g., "city_served" ≈ "serves" or "served")
    if (goldPred.includes(extPred) || extPred.includes(goldPred)) return true;

    return false;
  }

  /**
   * Check if two entity names match (fuzzy)
   */
  static entitiesMatch(name1: string, name2: string): boolean {
    const n1 = this.normalizeEntity(name1);
    const n2 = this.normalizeEntity(name2);

    // Exact match after normalization
    if (n1 === n2) return true;

    // One contains the other
    if (n1.includes(n2) || n2.includes(n1)) return true;

    // Similar length and high overlap
    if (n1.length > 3 && n2.length > 3) {
      const longer = Math.max(n1.length, n2.length);
      const shorter = Math.min(n1.length, n2.length);
      if (shorter / longer > 0.7) {
        // Check word overlap
        const words1 = new Set(n1.split(/\s+/));
        const words2 = new Set(n2.split(/\s+/));
        let overlap = 0;
        for (const w of words1) {
          if (words2.has(w)) overlap++;
        }
        const totalWords = Math.max(words1.size, words2.size);
        if (totalWords > 0 && overlap / totalWords >= 0.5) return true;
      }
    }

    return false;
  }

  /**
   * Check if an entity exists in a set using fuzzy matching
   */
  private static entityExistsInSet(entity: string, set: Set<string>): boolean {
    for (const candidate of set) {
      if (this.entitiesMatch(entity, candidate)) return true;
    }
    return false;
  }

  /**
   * Normalize entity name for comparison
   */
  static normalizeEntity(name: string): string {
    return name
      .toLowerCase()
      .trim()
      .replace(/_/g, ' ')
      .replace(/[^a-z0-9\s-]/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/\b(the|a|an)\s+/g, '')
      .trim();
  }

  /**
   * Normalize predicate for comparison
   */
  private static normalizePredicate(pred: string): string {
    return pred
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9_]/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_|_$/g, '');
  }

  /**
   * Check if two predicates are semantically equivalent
   */
  private static predicatesMappable(pred1: string, pred2: string): boolean {
    const mappings: Record<string, string[]> = {
      'city_served': ['serves', 'serves_city', 'city'],
      'located_in': ['location', 'place', 'in'],
      'is_part_of': ['part_of', 'belongs_to', 'member_of'],
      'country': ['located_in_country', 'nation'],
      'leader': ['led_by', 'headed_by', 'president', 'mayor'],
      'language': ['official_language', 'spoken_language'],
      'origin': ['birth_place', 'born_in', 'from', 'nationality'],
      'genre': ['music_genre', 'type_of_music'],
      'operating_organisation': ['operated_by', 'operator', 'run_by'],
      'birth_date': ['born', 'date_of_birth', 'birthday'],
      'death_date': ['died', 'date_of_death'],
      'birth_place': ['born_in', 'origin', 'native_of'],
      'death_place': ['died_in'],
      'associated_band': ['member_of', 'plays_for', 'associated_band_associated_musical_artist'],
      'record_label': ['signed_to', 'label'],
      'instrument': ['plays', 'plays_instrument'],
      'elevation_above_the_sea_level': ['elevation', 'altitude'],
      'runway_length': ['length_of_runway'],
      'related_to': ['associated_with', 'connected_to', 'has_property']
    };

    for (const [canonical, aliases] of Object.entries(mappings)) {
      const allNames = [canonical, ...aliases];
      if (allNames.includes(pred1) && allNames.includes(pred2)) return true;
      if ((pred1 === canonical && aliases.some(a => pred2.includes(a))) ||
          (pred2 === canonical && aliases.some(a => pred1.includes(a)))) return true;
    }

    return false;
  }

  /**
   * Calculate precision, recall, F1
   */
  private static calculateMetrics(tp: number, fp: number, fn: number): WebNLGEvaluationMetrics {
    const precision = tp + fp > 0 ? tp / (tp + fp) : 0;
    const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
    const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;

    return { precision, recall, f1, truePositives: tp, falsePositives: fp, falseNegatives: fn };
  }
}
