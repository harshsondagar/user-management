import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ElasticsearchService } from '@nestjs/elasticsearch';
import { InjectRepository } from '@nestjs/typeorm';
import type { estypes } from '@elastic/elasticsearch';
import { MoreThan, Repository } from 'typeorm';
import {
    Content,
    ContentAccessType,
    ContentStatus,
    ContentType,
} from '../content/entity/content-entity';
import {
    CONTENT_ALIAS,
    CONTENT_MAPPINGS,
    CONTENT_SETTINGS,
    ContentDoc,
    toDocument,
} from "./content.index"

export interface ContentSearchParams {
    q?: string;
    type?: ContentType;
    accessType?: ContentAccessType;
    year?: number;
    organizationId?: string;
    /** Active profile's maturity_level. Content above this is never returned. */
    maxMaturity: number;
    sort?: 'relevance' | 'newest' | 'year';
    page?: number;
    size?: number;
}

const buckets = (agg: any): { key: string | number; count: number }[] =>
    (agg?.buckets ?? []).map((b: any) => ({ key: b.key, count: b.doc_count }));

@Injectable()
export class ContentSearchService implements OnModuleInit {
    private readonly logger = new Logger(ContentSearchService.name);

    constructor(
        private readonly es: ElasticsearchService,
        @InjectRepository(Content)
        private readonly contentRepo: Repository<Content>,
    ) { }

    async onModuleInit() {
        try {
            await this.ensureAlias();
        } catch (err) {
            // Don't stop the whole API from booting if ES is briefly down.
            this.logger.error(`Could not initialise Elasticsearch: ${(err as Error).message}`);
        }
    }

    // ---------------------------------------------------------------- index mgmt

    private newIndexName() {
        return `${CONTENT_ALIAS}-${Date.now()}`;
    }

    private async ensureAlias() {
        if (await this.es.indices.existsAlias({ name: CONTENT_ALIAS })) return;
        await this.es.indices.create({
            index: this.newIndexName(),
            settings: CONTENT_SETTINGS,
            mappings: CONTENT_MAPPINGS,
            aliases: { [CONTENT_ALIAS]: {} },
        });
        this.logger.log(`Created index + alias "${CONTENT_ALIAS}"`);
    }

    // ---------------------------------------------------------------- writes

    /** Partial upsert: keeps `popularity` (written by another job) untouched. */
    async upsert(doc: ContentDoc) {
        await this.es.update({
            index: CONTENT_ALIAS,
            id: doc.id,
            doc,
            doc_as_upsert: true,
        });
    }

    async remove(id: string) {
        await this.es.delete({ index: CONTENT_ALIAS, id }, { ignore: [404] });
    }

    /** For a periodic job that computes popularity from watch_stats. */
    async setPopularity(id: string, popularity: number) {
        await this.es.update(
            { index: CONTENT_ALIAS, id, doc: { popularity } },
            { ignore: [404] },
        );
    }

    // ---------------------------------------------------------------- reindex

    private async *iterateDocs(batchSize = 500): AsyncGenerator<ContentDoc> {
        let lastId: string | null = null;
        while (true) {
            const rows: Content[] = await this.contentRepo.find({
                where: {
                    status: ContentStatus.PUBLISHED,
                    ...(lastId ? { id: MoreThan(lastId) } : {}),
                },
                relations: { seasons: { episodes: true }, organization: true },
                order: { id: 'ASC' }, // keyset pagination: stable even while rows change
                take: batchSize,
            });
            if (!rows.length) return;
            for (const row of rows) yield toDocument(row);
            lastId = rows[rows.length - 1].id;
        }
    }

    /**
     * Builds a brand-new index from Postgres, then atomically swaps the alias.
     * Use for the first load AND whenever you change the mapping/analyzers.
     * Search keeps working on the old index the whole time.
     */
    async reindexAll(): Promise<number> {
        const newIndex = this.newIndexName();
        await this.es.indices.create({
            index: newIndex,
            settings: CONTENT_SETTINGS,
            mappings: CONTENT_MAPPINGS,
        });

        const result = await this.es.helpers.bulk<ContentDoc>({
            datasource: this.iterateDocs(),
            onDocument: (doc) => ({ index: { _index: newIndex, _id: doc.id } }),
            onDrop: (d) =>
                this.logger.error(`Dropped ${d.document.id}: ${JSON.stringify(d.error)}`),
        });

        await this.es.indices.refresh({ index: newIndex });

        const current = (await this.es.indices
            .getAlias({ name: CONTENT_ALIAS })
            .catch(() => ({}))) as Record<string, unknown>;

        await this.es.indices.updateAliases({
            actions: [
                ...Object.keys(current).map((index) => ({ remove_index: { index } })),
                { add: { index: newIndex, alias: CONTENT_ALIAS } },
            ],
        });

        this.logger.log(
            `Reindexed ${result.successful} docs into ${newIndex} (${result.failed} failed)`,
        );
        return result.successful;
    }

    // ---------------------------------------------------------------- reads

    async search(p: ContentSearchParams) {
        const size = Math.min(p.size ?? 20, 50);
        const page = Math.max(p.page ?? 1, 1);
        const q = p.q?.trim();

        const filter: estypes.QueryDslQueryContainer[] = [
            { range: { maturityLevel: { lte: p.maxMaturity } } },
        ];
        if (p.type) filter.push({ term: { type: p.type } });
        if (p.accessType) filter.push({ term: { accessType: p.accessType } });
        if (p.year) filter.push({ term: { releaseYear: p.year } });
        if (p.organizationId) filter.push({ term: { organizationId: p.organizationId } });

        const must: estypes.QueryDslQueryContainer[] = q
            ? [
                {
                    bool: {
                        minimum_should_match: 1,
                        should: [
                            {
                                multi_match: {
                                    query: q,
                                    fields: [
                                        'title^4',
                                        'episodeTitles^2',
                                        'organizationName^1.5',
                                        'synopsis',
                                    ],
                                    fuzziness: 'AUTO', // typo tolerance
                                    prefix_length: 1,
                                },
                            },
                            // prefix matching ("stra" -> "Stranger Things")
                            { match: { 'title.autocomplete': { query: q, boost: 2 } } },
                        ],
                    },
                },
            ]
            : [{ match_all: {} }];

        let sort: estypes.Sort | undefined;
        if (p.sort === 'newest') sort = [{ createdAt: 'desc' }];
        else if (p.sort === 'year') sort = [{ releaseYear: { order: 'desc', missing: '_last' } }];
        else if (!q) sort = [{ popularity: { order: 'desc', missing: '_last' } }, { createdAt: 'desc' }];

        const res = await this.es.search<ContentDoc>({
            index: CONTENT_ALIAS,
            from: (page - 1) * size,
            size,
            sort,
            query: {
                function_score: {
                    query: { bool: { must, filter } },
                    functions: [
                        {
                            // popular titles win ties; 'sum' so popularity=0 doesn't zero the score
                            field_value_factor: {
                                field: 'popularity',
                                modifier: 'log1p',
                                factor: 0.1,
                                missing: 0,
                            },
                        },
                    ],
                    boost_mode: 'sum',
                },
            },
            aggs: {
                types: { terms: { field: 'type' } },
                accessTypes: { terms: { field: 'accessType' } },
                years: { terms: { field: 'releaseYear', size: 30, order: { _key: 'desc' } } },
                organizations: {
                    terms: { field: 'organizationId', size: 20 },
                    aggs: { name: { terms: { field: 'organizationName.keyword', size: 1 } } },
                },
            },
        });

        const total =
            typeof res.hits.total === 'number' ? res.hits.total : res.hits.total?.value ?? 0;
        const aggs: any = res.aggregations ?? {};

        return {
            total,
            page,
            size,
            items: res.hits.hits.map((h) => ({ ...h._source, score: h._score })),
            facets: {
                types: buckets(aggs.types),
                accessTypes: buckets(aggs.accessTypes),
                years: buckets(aggs.years),
                organizations: (aggs.organizations?.buckets ?? []).map((b: any) => ({
                    id: b.key,
                    name: b.name?.buckets?.[0]?.key ?? null,
                    count: b.doc_count,
                })),
            },
        };
    }

    async suggest(q: string, maxMaturity: number, limit = 8) {
        const res = await this.es.search<ContentDoc>({
            index: CONTENT_ALIAS,
            size: limit,
            _source: ['id', 'title', 'type', 'releaseYear', 'posterUrl'],
            query: {
                bool: {
                    must: [{ match: { 'title.autocomplete': { query: q } } }],
                    filter: [{ range: { maturityLevel: { lte: maxMaturity } } }],
                },
            },
        });
        return res.hits.hits.map((h) => h._source);
    }
}