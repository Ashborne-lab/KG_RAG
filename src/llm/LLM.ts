export interface LLMMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LLMResponse {
  content: string;
}

export interface LLM {
  chat(messages: LLMMessage[]): Promise<LLMResponse>;
}
