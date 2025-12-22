import { readFileSync } from 'fs';

export interface HotpotQAQuestion {
  id: string;
  question: string;
  answer: string;
  type: 'bridge' | 'comparison';
  level: 'easy' | 'medium' | 'hard';
  supportingFacts: Array<[string, number]>;
  context: Array<[string, string[]]>;
}

export class HotpotQAParser {
  /**
   * Parse HotpotQA JSON file
   */
  static parseFile(filePath: string): HotpotQAQuestion[] {
    console.log('🔍 Reading file from:', filePath);
    const content = readFileSync(filePath, 'utf-8');
    console.log('✅ File read, size:', (content.length / 1024 / 1024).toFixed(2), 'MB');
    
    console.log('🔍 Parsing JSON...');
    const data = JSON.parse(content);
    console.log('✅ JSON parsed, type:', typeof data, 'is array:', Array.isArray(data));
    
    if (!Array.isArray(data)) {
      throw new Error('Expected JSON to be an array');
    }
    
    console.log('🔍 Mapping', data.length, 'questions...');
    const questions = data.map((doc: any) => this.parseQuestion(doc));
    console.log('✅ Mapped to', questions.length, 'questions');
    
    return questions;
  }
  
  private static parseQuestion(doc: any): HotpotQAQuestion {
    return {
      id: doc._id,
      question: doc.question,
      answer: doc.answer,
      type: doc.type as 'bridge' | 'comparison',
      level: doc.level as 'easy' | 'medium' | 'hard',
      supportingFacts: doc.supporting_facts || [],
      context: doc.context || []
    };
  }
  
  /**
   * Extract all context paragraphs as plain text
   */
  static getContextText(question: HotpotQAQuestion): string {
    const paragraphs = question.context.map(([title, sentences]) => {
      return `${title}\n${sentences.join(' ')}`;
    });
    
    return paragraphs.join('\n\n');
  }
  
  /**
   * Get supporting facts text
   */
  static getSupportingFactsText(question: HotpotQAQuestion): string[] {
    const facts: string[] = [];
    
    for (const [title, sentenceId] of question.supportingFacts) {
      const contextItem = question.context.find(([t]) => t === title);
      if (contextItem) {
        const [, sentences] = contextItem;
        if (sentences[sentenceId]) {
          facts.push(`${title}: ${sentences[sentenceId]}`);
        }
      }
    }
    
    return facts;
  }
}
