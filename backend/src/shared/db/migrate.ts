import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { DrizzleDatabaseService } from './database.service';

/**
 * Run database migrations
 * Usage: npx ts-node src/shared/db/migrate.ts
 */
async function runMigrations() {
  const service = new DrizzleDatabaseService(
    new (require('@nestjs/config').ConfigService)(),
  );

  await service.onModuleInit();

  try {
    console.log('Running migrations...');
    await migrate(service.getDb(), {
      migrationsFolder: './drizzle/migrations',
    });
    console.log('Migrations completed successfully!');
  } catch (error) {
    console.error('Migration failed:', error);
    process.exit(1);
  } finally {
    await service.onModuleDestroy();
  }
}

runMigrations();