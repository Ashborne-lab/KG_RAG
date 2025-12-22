export class SimpleEntityExtractor {
  // Public entry point with configurable max entities
  static extractProperNouns(text: string, maxEntities: number = 30): string[] {
    const entities = new Set<string>();

    if (!text || !text.trim()) return [];

    const normalized = this.normalizeText(text);

    // 1. Multi-word proper nouns (e.g., "New York City", "United Nations")
    const multiWordPattern = /\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,4}\b/g;
    const multiMatches = normalized.match(multiWordPattern);
    if (multiMatches) {
      for (const match of multiMatches) {
        const cleaned = match.trim();
        if (this.isValidEntity(cleaned)) {
          entities.add(cleaned);
        }
      }
    }

    // 2. Single-word capitalized tokens (e.g., "BRCA1", "Olaparib", "Paris")
    const singleWordPattern = /\b[A-Z][\w-]+\b/g;
    const singleMatches = normalized.match(singleWordPattern);
    if (singleMatches) {
      for (const match of singleMatches) {
        const cleaned = match.trim();
        if (this.isValidEntity(cleaned)) {
          entities.add(cleaned);
        }
      }
    }

    return Array.from(entities).slice(0, maxEntities);
  }

  // Normalize common noise before regex matching
  private static normalizeText(text: string): string {
    return text
      // Normalize whitespace
      .replace(/\s+/g, ' ')
      // Keep sentence delimiters but ensure space after them
      .replace(/([.?!])(\w)/g, '$1 $2')
      .trim();
  }

  private static isValidEntity(candidate: string): boolean {
    // Very short tokens are almost never useful
    if (candidate.length <= 2) return false;

    // Filter out pure common words and pronouns
    if (this.isCommonWord(candidate)) return false;

    // Filter generic sentence-start capitalizations like "This", "That"
    if (this.isGenericSentenceStarter(candidate)) return false;

    // Filter days, months, etc. (customizable)
    if (this.isTemporalWord(candidate)) return false;

    return true;
  }

  private static isCommonWord(word: string): boolean {
    const common = new Set([
      'The', 'A', 'An', 'In', 'On', 'At', 'To', 'For', 'Of', 'And', 'But',
      'Or', 'As', 'If', 'When', 'Where', 'Why', 'How', 'What', 'Which',
      'Who', 'Whom', 'This', 'That', 'These', 'Those', 'It', 'Its', 'They',
      'He', 'She', 'We', 'You', 'I'
    ]);
    return common.has(word);
  }

  private static isGenericSentenceStarter(word: string): boolean {
    const starters = new Set([
      'This', 'That', 'These', 'Those', 'It', 'There', 'Here'
    ]);
    return starters.has(word);
  }

  private static isTemporalWord(word: string): boolean {
    const temporal = new Set([
      'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday',
      'January', 'February', 'March', 'April', 'May', 'June',
      'July', 'August', 'September', 'October', 'November', 'December',
      'Today', 'Tomorrow', 'Yesterday'
    ]);
    return temporal.has(word);
  }
}
