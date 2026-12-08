/**
 * Usage:  npm run search:reindex
 * package.json:
 *   "search:reindex": "ts-node -r tsconfig-paths/register src/search/reindex.ts"
 */
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { ContentSearchService } from './content.search.service';

async function main() {
    const app = await NestFactory.createApplicationContext(AppModule, {
        logger: ['log', 'warn', 'error'],
    });
    try {
        const count = await app.get(ContentSearchService).reindexAll();
        console.log(`Done. ${count} documents indexed.`);
    } finally {
        await app.close();
    }
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});