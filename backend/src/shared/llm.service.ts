import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import OpenAI from 'openai';

/** Pause for `ms` milliseconds. */
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LlmOptions {
  temperature?: number;
  maxTokens?: number;
}

@Injectable()
export class LlmService implements OnModuleInit {
  private readonly logger = new Logger(LlmService.name);
  private client: OpenAI;
  private model: string;
  private provider: 'openai' | 'ollama' | 'groq' | 'together' | 'openrouter' | 'gemini';

  constructor(private config: ConfigService) {}

  onModuleInit() {
    const provider = this.config.get<string>('LLM_PROVIDER', 'openai') as
      | 'openai'
      | 'ollama'
      | 'groq'
      | 'together'
      | 'openrouter'
      | 'gemini';

    if (provider === 'ollama' || this.config.get<string>('ENABLE_OLLAMA', 'false') === 'true') {
      const baseURL = this.config.get<string>(
        'OLLAMA_BASE_URL',
        'http://localhost:11434',
      );
      this.model = this.config.get<string>('OLLAMA_CHAT_MODEL', 'qwen3:8b');
      this.provider = 'ollama';
      // Ollama exposes an OpenAI-compatible endpoint at /v1
      this.client = new OpenAI({
        baseURL: `${baseURL.replace(/\/$/, '')}/v1`,
        apiKey: 'ollama', // required by the SDK but ignored by Ollama
      });
      this.logger.log(
        `LLM provider: Ollama  model=${this.model}  url=${baseURL}`,
      );
    } else if (provider === 'groq') {
      const apiKey = this.config.get<string>('GROQ_API_KEY', '');
      if (!apiKey) {
        throw new Error('GROQ_API_KEY is required when LLM_PROVIDER=groq');
      }
      this.model = this.config.get<string>(
        'GROQ_CHAT_MODEL',
        'openai/gpt-oss-120b',
      );
      this.provider = 'groq';
      const baseURL = this.config.get<string>(
        'GROQ_BASE_URL',
        'https://api.groq.com/openai/v1',
      );
      this.client = new OpenAI({
        baseURL: baseURL.replace(/\/$/, ''),
        apiKey,
      });
      this.logger.log(
        `LLM provider: Groq  model=${this.model}  url=${baseURL}`,
      );
    } else if (provider === 'together') {
      const apiKey = this.config.get<string>('TOGETHER_API_KEY', '');
      if (!apiKey) {
        throw new Error('TOGETHER_API_KEY is required when LLM_PROVIDER=together');
      }
      this.model = this.config.get<string>(
        'TOGETHER_CHAT_MODEL',
        'meta-llama/Llama-3.1-70B-Instruct-Turbo',
      );
      this.provider = 'together';
      const baseURL = this.config.get<string>(
        'TOGETHER_BASE_URL',
        'https://api.together.xyz/v1',
      );
      this.client = new OpenAI({
        baseURL: baseURL.replace(/\/$/, ''),
        apiKey,
      });
      this.logger.log(
        `LLM provider: Together AI  model=${this.model}  url=${baseURL}`,
      );
    } else if (provider === 'openrouter') {
      const apiKey = this.config.get<string>('OPENROUTER_API_KEY', '');
      if (!apiKey) {
        throw new Error('OPENROUTER_API_KEY is required when LLM_PROVIDER=openrouter');
      }
      this.model = this.config.get<string>(
        'OPENROUTER_CHAT_MODEL',
        'meta-llama/llama-3.1-70b-instruct',
      );
      this.provider = 'openrouter';
      const baseURL = this.config.get<string>(
        'OPENROUTER_BASE_URL',
        'https://openrouter.ai/api/v1',
      );
      this.client = new OpenAI({
        baseURL: baseURL.replace(/\/$/, ''),
        apiKey,
        defaultHeaders: {
          'HTTP-Referer': this.config.get<string>('FRONTEND_URL', 'http://localhost:3001'),
          'X-Title': 'CIT Code Intelligence Tool',
        },
      });
      this.logger.log(
        `LLM provider: OpenRouter  model=${this.model}  url=${baseURL}`,
      );
    } else if (provider === 'gemini') {
      const apiKey = this.config.get<string>('GEMINI_API_KEY', '');
      if (!apiKey) {
        throw new Error('GEMINI_API_KEY is required when LLM_PROVIDER=gemini');
      }
      this.model = this.config.get<string>(
        'GEMINI_CHAT_MODEL',
        'gemini-1.5-flash',
      );
      this.provider = 'gemini';
      const baseURL = this.config.get<string>(
        'GEMINI_BASE_URL',
        'https://generativelanguage.googleapis.com/v1beta/openai/',
      );
      this.client = new OpenAI({
        baseURL: baseURL.replace(/\/$/, ''),
        apiKey,
      });
      this.logger.log(
        `LLM provider: Google Gemini  model=${this.model}  url=${baseURL}`,
      );
    } else {
      this.model = this.config.get<string>('OPENAI_CHAT_MODEL', 'gpt-4o-mini');
      this.provider = 'openai';
      this.client = new OpenAI({
        apiKey: this.config.get<string>('OPENAI_API_KEY', ''),
      });
      this.logger.log(`LLM provider: OpenAI  model=${this.model}`);
    }
  }

  async chat(
    messages: LlmMessage[],
    options: LlmOptions = {},
  ): Promise<string> {
    const { temperature = 0.2, maxTokens = 4096 } = options;
    const MAX_RETRIES = 3;
    let lastErr: any;

    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
      try {
        const completion = await this.client.chat.completions.create({
          model: this.model,
          messages,
          temperature,
          max_tokens: maxTokens,
        });
        return (
          completion.choices[0]?.message?.content ?? 'No response generated.'
        );
      } catch (err: any) {
        lastErr = err;
        const status: number | undefined = err?.status ?? err?.response?.status;

        // Retry on 429 (rate-limit / quota) and 5xx with exponential backoff
        if (
          (status === 429 || (status && status >= 500)) &&
          attempt < MAX_RETRIES
        ) {
          const delay = Math.pow(2, attempt) * 1000; // 2s, 4s
          this.logger.warn(
            `LLM ${status} — retrying in ${delay / 1000}s (attempt ${attempt}/${MAX_RETRIES})`,
          );
          await sleep(delay);
          continue;
        }

        // Non-retryable or exhausted retries
        this.logger.error(`LLM call failed (${this.provider})`, err?.message);
        const hint = this.getErrorHint(status);
        throw new Error(`LLM error: ${err?.message ?? 'unknown'}. ${hint}`);
      }
    }

    // Should never reach here but TypeScript needs a return
    throw new Error(
      `LLM error (exhausted retries): ${lastErr?.message ?? 'unknown'}`,
    );
  }

  async *chatStream(
    messages: LlmMessage[],
    options: LlmOptions = {},
  ): AsyncGenerator<string, void, unknown> {
    const { temperature = 0.2, maxTokens = 4096 } = options;
    const MAX_RETRIES = 3;
    let lastErr: any;

    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
      try {
        const stream = await this.client.chat.completions.create({
          model: this.model,
          messages,
          temperature,
          max_tokens: maxTokens,
          stream: true,
        });

        for await (const chunk of stream) {
          const token = chunk.choices[0]?.delta?.content;
          if (token) {
            yield token;
          }
        }
        return;
      } catch (err: any) {
        lastErr = err;
        const status: number | undefined = err?.status ?? err?.response?.status;

        // Retry on 429 (rate-limit / quota) and 5xx with exponential backoff
        if (
          (status === 429 || (status && status >= 500)) &&
          attempt < MAX_RETRIES
        ) {
          const delay = Math.pow(2, attempt) * 1000; // 2s, 4s
          this.logger.warn(
            `LLM stream ${status} — retrying in ${delay / 1000}s (attempt ${attempt}/${MAX_RETRIES})`,
          );
          await sleep(delay);
          continue;
        }

        // Non-retryable or exhausted retries
        this.logger.error(`LLM stream failed (${this.provider})`, err?.message);
        const hint = this.getErrorHint(status);
        throw new Error(
          `LLM stream error: ${err?.message ?? 'unknown'}. ${hint}`,
        );
      }
    }

    // Should never reach here but TypeScript needs a return
    throw new Error(
      `LLM stream error (exhausted retries): ${lastErr?.message ?? 'unknown'}`,
    );
  }

  private getErrorHint(status?: number): string {
    if (status === 429) {
      switch (this.provider) {
        case 'openai':
          return `OpenAI quota exceeded. Consider switching to Groq (set LLM_PROVIDER=groq in backend/.env), Together AI, or upgrading your OpenAI plan.`;
        case 'groq':
          return `Groq rate limit hit. Check your usage at console.groq.com or switch providers.`;
        case 'together':
          return `Together AI rate limit hit. Check your credits or switch providers.`;
        case 'openrouter':
          return `OpenRouter rate limit hit. Check your credits or switch providers.`;
        case 'ollama':
          return `Ollama rate limit hit (unexpected). Check if model is loaded.`;
        case 'gemini':
          return `Gemini rate limit hit. Check your usage at aistudio.google.com or switch providers.`;
      }
    }
    switch (this.provider) {
      case 'ollama':
        return `Ensure Ollama is running and the model "${this.model}" is pulled (\`ollama pull ${this.model}\`).`;
      case 'groq':
        return `Check your GROQ_API_KEY in backend/.env and verify model "${this.model}" is available.`;
      case 'together':
        return `Check your TOGETHER_API_KEY in backend/.env and verify model "${this.model}" is available.`;
      case 'openrouter':
        return `Check your OPENROUTER_API_KEY in backend/.env and verify model "${this.model}" is available.`;
      case 'gemini':
        return `Check your GEMINI_API_KEY in backend/.env and verify model "${this.model}" is available at aistudio.google.com.`;
      default:
        return `Check your OPENAI_API_KEY in backend/.env.`;
    }
  }

  getProvider(): string {
    return this.provider;
  }

  getModel(): string {
    return this.model;
  }
}