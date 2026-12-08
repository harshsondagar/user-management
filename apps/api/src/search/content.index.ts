import type { estypes } from '@elastic/elasticsearch';

import { Content, ContentAccessType, ContentType } from '../content/entity/content-entity';

/** Queries and writes always go through this alias, never a concrete index. */
export const CONTENT_ALIAS = 'content';

export interface ContentDoc {
    id: string;
    type: ContentType;
    title: string;
    synopsis: string | null;
    releaseYear: number | null;
    posterUrl: string | null;
    backdropUrl: string | null;
    maturityLevel: number;
    accessType: ContentAccessType;
    organizationId: string;
    organizationName: string | null;
    durationSeconds: number | null;
    seasonCount: number;
    episodeCount: number;
    episodeTitles: string[];
    /** Written by a separate job (from watch_stats), NOT by entity sync. */
    popularity?: number;
    createdAt: Date;
    updatedAt: Date;
}

export const CONTENT_SETTINGS: estypes.IndicesIndexSettings = {
    number_of_shards: 1,
    number_of_replicas: 0, // raise to 1+ in production
    analysis: {
        filter: {
            autocomplete_filter: { type: 'edge_ngram', min_gram: 2, max_gram: 15 },
        },
        analyzer: {
            // "stra" -> st, str, stra ... stored at index time
            autocomplete_index: {
                type: 'custom',
                tokenizer: 'standard',
                filter: ['lowercase', 'asciifolding', 'autocomplete_filter'],
            },
            // the user's typing is NOT n-grammed at search time
            autocomplete_search: {
                type: 'custom',
                tokenizer: 'standard',
                filter: ['lowercase', 'asciifolding'],
            },
        },
    },
};

export const CONTENT_MAPPINGS: estypes.MappingTypeMapping = {
    dynamic: 'strict', // reject unknown fields instead of silently mapping them
    properties: {
        id: { type: 'keyword' },
        type: { type: 'keyword' },
        accessType: { type: 'keyword' },
        organizationId: { type: 'keyword' },
        organizationName: {
            type: 'text',
            fields: { keyword: { type: 'keyword', ignore_above: 256 } },
        },
        title: {
            type: 'text',
            fields: {
                autocomplete: {
                    type: 'text',
                    analyzer: 'autocomplete_index',
                    search_analyzer: 'autocomplete_search',
                },
                keyword: { type: 'keyword', ignore_above: 256 },
            },
        },
        synopsis: { type: 'text', analyzer: 'english' },
        episodeTitles: { type: 'text' },
        releaseYear: { type: 'short' },
        maturityLevel: { type: 'short' },
        durationSeconds: { type: 'integer' },
        seasonCount: { type: 'integer' },
        episodeCount: { type: 'integer' },
        popularity: { type: 'float' },
        // display-only: returned in results, never searched
        posterUrl: { type: 'keyword', index: false, doc_values: false },
        backdropUrl: { type: 'keyword', index: false, doc_values: false },
        createdAt: { type: 'date' },
        updatedAt: { type: 'date' },
    },
};

/**
 * Content must be loaded with relations:
 *   { seasons: { episodes: true }, organization: true }
 */
export function toDocument(content: Content): ContentDoc {
    const seasons = content.seasons ?? [];
    const episodes = seasons.flatMap((s) => s.episodes ?? []);

    return {
        id: content.id,
        type: content.type,
        title: content.title,
        synopsis: content.synopsis ?? null,
        releaseYear: content.releaseYear ?? null,
        posterUrl: content.posterUrl ?? null,
        backdropUrl: content.backdropUrl ?? null,
        maturityLevel: content.maturityLevel,
        accessType: content.accessType,
        organizationId: content.organizationId,
        // adjust if your Organization entity names this field differently
        organizationName: content.organization.organizationName ?? null,
        durationSeconds: content.durationSeconds ?? null,
        seasonCount: seasons.length,
        episodeCount: episodes.length,
        episodeTitles: episodes.map((e) => e.title),
        createdAt: content.createdAt,
        updatedAt: content.updatedAt,
    };
}