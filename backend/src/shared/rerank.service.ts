import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import OpenAI from 'openai';

interface JinaRerankResponse {
  results: { index: number; relevance_score: number }[];
}

interface VoyageRerankResponse {
  data: { index: number; relevance_score: number }[];
}

@Injectable()
export class RerankService implements OnModuleInit {
  private readonly logger = new Logger(RerankService.name);
  private cohereClient: any;
  private jinaClient: OpenAI | null = null;
  private voyageClient: OpenAI | null = null;
  private openrouterClient: OpenAI | null = null;
  private provider: 'cohere' | 'jina' | 'voyage' | 'openrouter' = 'cohere';
  private enabled = false;
  private model: string;

  constructor(private config: ConfigService) {}

  async onModuleInit() {
    const provider = this.config.get<string>('RERANK_PROVIDER', 'cohere') as
      | 'cohere'
      | 'jina'
      | 'voyage'
      | 'openrouter';

    this.provider = provider;

    if (provider === 'jina') {
      const apiKey = this.config.get<string>('JINA_API_KEY', '');
      if (apiKey) {
        this.model = this.config.get<string>(
          'JINA_RERANK_MODEL',
          'jina-reranker-v2-base-multilingual',
        );
        const baseURL = this.config.get<string>(
          'JINA_RERANK_BASE_URL',
          'https://api.jina.ai/v1',
        );
        this.jinaClient = new OpenAI({
          baseURL: baseURL.replace(/\/$/, ''),
          apiKey,
        });
        this.enabled = true;
        this.logger.log(`Jina AI re-ranking enabled: ${this.model}`);
      } else {
        this.logger.warn('JINA_API_KEY not set — Jina re-ranking disabled');
      }
    } else if (provider === 'voyage') {
      const apiKey = this.config.get<string>('VOYAGE_API_KEY', '');
      if (apiKey) {
        this.model = this.config.get<string>(
          'VOYAGE_RERANK_MODEL',
          'rerank-3',
        );
        const baseURL = this.config.get<string>(
          'VOYAGE_RERANK_BASE_URL',
          'https://api.voyageai.com/v1',
        );
        this.voyageClient = new OpenAI({
          baseURL: baseURL.replace(/\/$/, ''),
          apiKey,
        });
        this.enabled = true;
        this.logger.log(`Voyage AI re-ranking enabled: ${this.model}`);
      } else {
        this.logger.warn('VOYAGE_API_KEY not set — Voyage re-ranking disabled');
      }
    } else if (provider === 'openrouter') {
      const apiKey = this.config.get<string>('OPENROUTER_API_KEY', '');
      if (apiKey) {
        this.model = this.config.get<string>(
          'OPENROUTER_RERANK_MODEL',
          'nvidia/nemotron-3.5-rerank-8b:free',
        );
        this.provider = 'openrouter';
        const baseURL = this.config.get<string>(
          'OPENROUTER_RERANK_BASE_URL',
          'https://openrouter.ai/api/v1',
        );
        this.openrouterClient = new OpenAI({
          baseURL: baseURL.replace(/\/$/, ''),
          apiKey,
        });
        this.enabled = true;
        this.logger.log(`OpenRouter re-ranking enabled: ${this.model}`);
      } else {
        this.logger.warn('OPENROUTER_API_KEY not set — OpenRouter re-ranking disabled');
      }
    } else {
      // Default: Cohere
      const apiKey = this.config.get<string>('COHERE_API_KEY', '');
      if (apiKey) {
        try {
          const { CohereClient } = await import('cohere-ai');
          this.cohereClient = new CohereClient({ token: apiKey });
          this.model = this.config.get<string>(
            'COHERE_RERANK_MODEL',
            'rerank-v3.5',
          );
          this.enabled = true;
          this.logger.log(`Cohere re-ranking enabled: ${this.model}`);
        } catch (err: any) {
          this.logger.warn(`Cohere SDK not available: ${err.message}`);
        }
      } else {
        this.logger.log(
          'COHERE_API_KEY not set — re-ranking disabled, using raw retrieval',
        );
      }
    }
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  getProvider(): string {
    return this.provider;
  }

  getModel(): string {
    return this.model;
  }

  /**
   * Re-ranks documents against a query using the configured provider.
   * Returns indices of the top N documents sorted by relevance.
   * Falls back to returning the first topN indices if provider is unavailable.
   */
  async rerank(
    query: string,
    documents: string[],
    topN: number,
  ): Promise<number[]> {
    if (!this.enabled || documents.length === 0) {
      return documents.slice(0, topN).map((_, i) => i);
    }

    try {
      if (this.provider === 'jina' && this.jinaClient) {
        return await this.rerankJina(query, documents, topN);
      } else if (this.provider === 'voyage' && this.voyageClient) {
        return await this.rerankVoyage(query, documents, topN);
      } else if (this.provider === 'openrouter' && this.openrouterClient) {
        return await this.rerankOpenRouter(query, documents, topN);
      } else if (this.provider === 'cohere' && this.cohereClient) {
        return await this.rerankCohere(query, documents, topN);
      }
    } catch (err: any) {
      this.logger.warn(`${this.provider} rerank failed, falling back: ${err.message}`);
    }

    // Fallback: return first topN indices
    return documents.slice(0, topN).map((_, i) => i);
  }

  private async rerankJina(
    query: string,
    documents: string[],
    topN: number,
  ): Promise<number[]> {
    const baseURL = this.config.get<string>(
      'JINA_RERANK_BASE_URL',
      'https://api.jina.ai/v1',
    );
    const apiKey = this.config.get<string>('JINA_API_KEY', '');

    const response = await fetch(`${baseURL.replace(/\/$/, '')}/rerank`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: this.model,
        query,
        documents,
        top_n: Math.min(topN, documents.length),
      }),
    });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`Jina rerank failed: ${response.status} ${error}`);
    }

    const data = (await response.json()) as JinaRerankResponse;
    const indices = data.results.map((r) => r.index);
    this.logger.debug(`Jina re-ranked ${documents.length} docs → top ${indices.length}`);
    return indices;
  }

  private async rerankVoyage(
    query: string,
    documents: string[],
    topN: number,
  ): Promise<number[]> {
    const baseURL = this.config.get<string>(
      'VOYAGE_RERANK_BASE_URL',
      'https://api.voyageai.com/v1',
    );
    const apiKey = this.config.get<string>('VOYAGE_API_KEY', '');

    const response = await fetch(`${baseURL.replace(/\/$/, '')}/rerank`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: this.model,
        query,
        documents,
        top_k: Math.min(topN, documents.length),
      }),
    });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`Voyage rerank failed: ${response.status} ${error}`);
    }

    const data = (await response.json()) as VoyageRerankResponse;
    const indices = data.data.map((r) => r.index);
    this.logger.debug(`Voyage re-ranked ${documents.length} docs → top ${indices.length}`);
    return indices;
  }

  private async rerankCohere(
    query: string,
    documents: string[],
    topN: number,
  ): Promise<number[]> {
    const response = await this.cohereClient.v2.rerank({
      model: this.model,
      query,
      documents,
      topN: Math.min(topN, documents.length),
    });

    const indices = response.results.map((r: { index: number }) => r.index);
    this.logger.debug(`Cohere re-ranked ${documents.length} docs → top ${indices.length}`);
    return indices;
  }

  private async rerankOpenRouter(
    query: string,
    documents: string[],
    topN: number,
  ): Promise<number[]> {
    const baseURL = this.config.get<string>(
      'OPENROUTER_RERANK_BASE_URL',
      'https://openrouter.ai/api/v1',
    );
    const apiKey = this.config.get<string>('OPENROUTER_API_KEY', '');

    const response = await fetch(`${baseURL.replace(/\/$/, '')}/rerank`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: this.model,
        query,
        documents,
        top_n: Math.min(topN, documents.length),
      }),
    });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`OpenRouter rerank failed: ${response.status} ${error}`);
    }

    const data = (await response.json()) as { results: { index: number; relevance_score: number }[] };
    const indices = data.results.map((r) => r.index);
    this.logger.debug(`OpenRouter re-ranked ${documents.length} docs → top ${indices.length}`);
    return indices;
  }
}