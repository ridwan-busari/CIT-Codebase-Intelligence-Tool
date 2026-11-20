import { Module, Global } from '@nestjs/common';
import { DbModule } from './db/db.module';
import { EmbeddingsService } from './embeddings.service';
import { VectorstoreService } from './vectorstore.service';
import { DatabaseService } from './database.service';
import { LlmService } from './llm.service';
import { RerankService } from './rerank.service';
import { CacheService } from './cache.service';

@Global()
@Module({
  imports: [DbModule],
  providers: [
    EmbeddingsService,
    VectorstoreService,
    DatabaseService,
    LlmService,
    RerankService,
    CacheService,
  ],
  exports: [
    DbModule,
    EmbeddingsService,
    VectorstoreService,
    DatabaseService,
    LlmService,
    RerankService,
    CacheService,
  ],
})
export class SharedModule {}
