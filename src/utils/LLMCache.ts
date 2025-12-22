import { readFileSync, writeFileSync, existsSync } from 'fs';
import { createHash } from 'crypto';

export class LLMCache {
  private cache: Map<string, string> = new Map();
  private file: string;
  private hits: number = 0;
  private misses: number = 0;
  
  constructor(file: string = 'llm-cache.json') {
    this.file = file;
    if (existsSync(file)) {
      try {
        const data = JSON.parse(readFileSync(file, 'utf-8'));
        this.cache = new Map(Object.entries(data));
        console.log(`💾 Loaded ${this.cache.size} cached responses`);
      } catch (e) {
        console.log('💾 Starting fresh cache');
      }
    }
  }
  
  hash(input: any): string {
    return createHash('md5').update(JSON.stringify(input)).digest('hex');
  }
  
  async get<T>(key: any, fn: () => Promise<T>): Promise<T> {
    const cacheKey = this.hash(key);
    
    if (this.cache.has(cacheKey)) {
      this.hits++;
      console.log(`💾 Cache HIT! (${this.hits} hits, ${this.misses} misses)`);
      return JSON.parse(this.cache.get(cacheKey)!);
    }
    
    this.misses++;
    console.log(`🔄 Cache MISS - calling API... (${this.hits} hits, ${this.misses} misses)`);
    const result = await fn();
    this.cache.set(cacheKey, JSON.stringify(result));
    this.save();
    
    return result;
  }
  
  private save() {
    const obj = Object.fromEntries(this.cache);
    writeFileSync(this.file, JSON.stringify(obj, null, 2));
  }
  
  getStats() {
    return {
      size: this.cache.size,
      hits: this.hits,
      misses: this.misses,
      hitRate: this.hits / (this.hits + this.misses) * 100
    };
  }
}
