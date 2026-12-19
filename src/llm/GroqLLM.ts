import Groq from 'groq-sdk';
import type { LLM, LLMMessage, LLMResponse } from './LLM.js';
import { LLMCache } from '../utils/LLMCache.js';

// Define an interface for the options
export interface LLMOptions {
  temperature?: number;
  max_tokens?: number;
  jsonMode?: boolean;
}

export class GroqLLM implements LLM {
  private clients: Groq[];
  private currentIndex: number = 0;
  private cache: LLMCache;
  private model: string;

  constructor(apiKeys: string[], model: string = 'qwen/qwen3.6-27b') {
    if (!apiKeys || apiKeys.length === 0) {
      throw new Error('At least one GROQ_API_KEY is required');
    }
    this.clients = apiKeys.map(key => new Groq({ apiKey: key }));
    this.model = model;
    this.cache = new LLMCache('.groq_cache.json');
    console.log(`Loaded ${this.clients.length} Groq API key(s)`);
  }

  // UPDATED: Now accepts an options object
  async chat(messages: LLMMessage[], options?: LLMOptions): Promise<LLMResponse> {
    // We pass the options to the retry logic
    const response = await this.cache.get(messages, async () => {
      return await this.chatWithRetry(messages, 0, options);
    });
    return response;
  }

  // UPDATED: Now accepts options
  private async chatWithRetry(messages: LLMMessage[], attempt: number, options?: LLMOptions): Promise<LLMResponse> {
    const maxAttempts = this.clients.length;
    
    try {
      const client = this.clients[this.currentIndex];
      if (!client) {
        throw new Error('No Groq client available');
      }

      // Prepare request options
      const requestOptions: any = {
        messages: messages as any,
        model: this.model,
        // Use the provided temperature, or default to 0 if not provided
        temperature: options?.temperature ?? 0, 
        // Use the provided max_tokens, or default to 4096
        max_tokens: options?.max_tokens ?? 4096,
      };

      // Handle JSON mode if requested
      if (options?.jsonMode) {
        requestOptions.response_format = { type: 'json_object' };
      }

      const completion = await client.chat.completions.create(requestOptions);

      const message = completion.choices[0]?.message;
      // Reasoning models put the answer in content and thinking in reasoning.
      // Only fall back to reasoning if content is truly empty.
      let content = message?.content;
      if (!content && (message as any)?.reasoning) {
        // The model exhausted tokens on reasoning — try to extract JSON from it
        const reasoning = (message as any).reasoning;
        const jsonMatch = reasoning.match(/\{[\s\S]*"relationships"\s*:\s*\[/);
        if (jsonMatch) {
          const startIdx = reasoning.indexOf(jsonMatch[0]);
          const fromStart = reasoning.substring(startIdx);
          const lastBrace = fromStart.lastIndexOf('}');
          content = lastBrace !== -1 ? fromStart.substring(0, lastBrace + 1) : reasoning;
        } else {
          content = reasoning;
        }
      }
      if (!content) {
        throw new Error('No content in response');
      }

      // Strip <think>...</think> tags (Qwen models wrap reasoning in these)
      content = content.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
      // If think tag was never closed (model ran out of tokens mid-thinking), 
      // strip everything from <think> onwards and try what's before it
      if (content.includes('<think>')) {
        content = content.substring(0, content.indexOf('<think>')).trim();
      }

      return {
        content: content,
      };
    } catch (error: any) {
      // Check if it's a rate limit error
      if (error?.status === 413 || error?.error?.error?.code === 'rate_limit_exceeded') {
        console.log(`API key ${this.currentIndex + 1} hit rate limit`);
        
        if (attempt < maxAttempts + 2) { // Increased retry tolerance slightly
          // Switch to next API key
          this.currentIndex = (this.currentIndex + 1) % this.clients.length;
          console.log(`Switching to API key ${this.currentIndex + 1}/${this.clients.length}`);
          
          // Retry with next API key
          return await this.chatWithRetry(messages, attempt + 1, options);
        } else {
          console.log('All API keys exhausted. Waiting 60s...');
          await this.sleep(60000);
          this.currentIndex = 0;
          return await this.chatWithRetry(messages, 0, options);
        }
      }
      
      throw error;
    }
  }

  getCacheStats(): any {
    return this.cache.getStats();
  }

  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}