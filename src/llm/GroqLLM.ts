import Groq from 'groq-sdk';
import { LLMCache } from '../utils/LLMCache.js';

export interface Message {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatResponse {
  content: string;
}

export class GroqLLM {
  private client: Groq;
  private cache: LLMCache;
  private model: string;
  
  constructor(apiKey: string, model: string = 'llama-3.1-8b-instant') {
    this.client = new Groq({ apiKey });
    this.model = model;
    this.cache = new LLMCache(`groq-cache-${model}.json`);
  }
  
  async chat(messages: Message[]): Promise<ChatResponse> {
    // Cache key includes model + messages
    const cacheKey = { model: this.model, messages };
    
    const content = await this.cache.get(cacheKey, async () => {
      
      const response = await this.client.chat.completions.create({
        model: this.model,
        messages: messages as any,
        temperature: 0.1,
        max_tokens: 4096
      });
      
      return response.choices[0]?.message?.content || '';
    });
    
    return { content };
  }
  
  getCacheStats() {
    return this.cache.getStats();
  }
}
