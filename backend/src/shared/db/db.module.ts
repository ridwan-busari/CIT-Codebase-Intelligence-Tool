import { Module, Global } from '@nestjs/common';
import { DrizzleDatabaseService } from './database.service';

@Global()
@Module({
  providers: [DrizzleDatabaseService],
  exports: [DrizzleDatabaseService],
})
export class DbModule {}