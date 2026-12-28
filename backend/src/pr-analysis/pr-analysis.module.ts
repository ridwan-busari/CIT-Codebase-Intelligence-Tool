import { Module } from '@nestjs/common';
import { PrAnalysisController } from './pr-analysis.controller';
import { PrAnalysisService } from './pr-analysis.service';
import { QueryModule } from '../query/query.module';

@Module({
  imports: [QueryModule],
  controllers: [PrAnalysisController],
  providers: [PrAnalysisService],
})
export class PrAnalysisModule {}
