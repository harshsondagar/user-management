import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import {
    DataSource,
    EntityManager,
    EntityMetadata,
    EntitySubscriberInterface,
    InsertEvent,
    RecoverEvent,
    RemoveEvent,
    Repository,
    SoftRemoveEvent,
    UpdateEvent,
} from 'typeorm';
import { Content, ContentStatus } from "../content/entity/content-entity"
import { Season } from '../content/entity/season-entity';
import { Episode } from '../content/entity/episode-entity';
import { toDocument } from './content.index';
import { ContentSearchService } from './content.search.service';

/**
 * Collects changed content IDs and re-syncs each one ~1.5s later.
 *  - de-duplicates: editing 20 episodes in a row = 1 ES write
 *  - runs after the DB transaction has (almost certainly) committed
 * Upgrade path: replace enqueue() with a BullMQ job for retries + persistence.
 */
@Injectable()
export class ContentSyncService {
    private readonly logger = new Logger(ContentSyncService.name);
    private readonly pending = new Set<string>();
    private timer?: NodeJS.Timeout;

    constructor(
        @InjectRepository(Content)
        private readonly contentRepo: Repository<Content>,
        private readonly search: ContentSearchService,
    ) { }

    enqueue(contentId: string) {
        this.pending.add(contentId);
        if (!this.timer) this.timer = setTimeout(() => void this.flush(), 1500);
    }

    private async flush() {
        const ids = [...this.pending];
        this.pending.clear();
        this.timer = undefined;

        for (const id of ids) {
            try {
                await this.syncOne(id);
            } catch (err) {
                // Safe to ignore long-term: `npm run search:reindex` repairs any drift.
                this.logger.error(`Sync failed for content ${id}: ${(err as Error).message}`);
            }
        }
    }

    async syncOne(id: string) {
        const content = await this.contentRepo.findOne({
            where: { id }, // soft-deleted rows are excluded automatically
            relations: { seasons: { episodes: true }, organization: true },
        });

        // Draft, archived, soft-deleted or hard-deleted -> must not be searchable.
        if (!content || content.status !== ContentStatus.PUBLISHED) {
            await this.search.remove(id);
            return;
        }
        await this.search.upsert(toDocument(content));
    }
}

type AnyEvent = {
    metadata: EntityMetadata;
    manager: EntityManager;
    entity?: any;
    databaseEntity?: any;
    entityId?: any;
};

@Injectable()
export class ContentSearchSubscriber implements EntitySubscriberInterface {
    private readonly logger = new Logger(ContentSearchSubscriber.name);

    constructor(
        @InjectDataSource() dataSource: DataSource,
        private readonly sync: ContentSyncService,
    ) {
        dataSource.subscribers.push(this); // register with TypeORM
    }

    afterInsert(e: InsertEvent<any>) { return this.handle(e); }
    afterUpdate(e: UpdateEvent<any>) { return this.handle(e); }
    afterRemove(e: RemoveEvent<any>) { return this.handle(e); }
    afterSoftRemove(e: SoftRemoveEvent<any>) { return this.handle(e); }
    afterRecover(e: RecoverEvent<any>) { return this.handle(e); }

    private async handle(e: AnyEvent) {
        try {
            const target = e.metadata.target;
            if (target !== Content && target !== Season && target !== Episode) return;

            // merge so partial saves ({ id, title }) still know their parent IDs
            const row = { ...(e.databaseEntity ?? {}), ...(e.entity ?? {}) };

            if (target === Content) {
                const id = row.id ?? e.entityId;
                if (id) this.sync.enqueue(id);
            } else if (target === Season) {
                if (row.seriesId) this.sync.enqueue(row.seriesId);
            } else if (row.seasonId) {
                // Episode -> look up its series using the SAME manager (same transaction)
                const season = await e.manager.findOne(Season, {
                    where: { id: row.seasonId },
                    select: { id: true, seriesId: true },
                });
                if (season) this.sync.enqueue(season.seriesId);
            }
        } catch (err) {
            // a search-sync problem must never break the user's DB write
            this.logger.error(`Subscriber error: ${(err as Error).message}`);
        }
    }
}