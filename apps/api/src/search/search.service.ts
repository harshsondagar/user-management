// search/search.service.ts
import { Injectable, OnModuleInit } from '@nestjs/common';
import { ElasticsearchService } from '@nestjs/elasticsearch';
import { estypes } from '@elastic/elasticsearch';


export interface ProductDoc {
    id: string;
    name: string;
    description: string;
    category: string;
    price: number;
}

@Injectable()
export class SearchService implements OnModuleInit {
    private readonly index = 'products';

    constructor(private readonly es: ElasticsearchService) { }

    async onModuleInit() {
        const exists = await this.es.indices.exists({ index: this.index });
        if (!exists) {
            await this.es.indices.create({
                index: this.index,
                mappings: {
                    properties: {
                        name: { type: 'text' },
                        description: { type: 'text' },
                        category: { type: 'keyword' },
                        price: { type: 'float' },
                    },
                },
            });
        }
    }

    async indexProduct(doc: ProductDoc): Promise<estypes.IndexResponse> {
        return this.es.index({
            index: this.index,
            id: doc.id,        // same ID as your DB row, so re-indexing overwrites
            document: doc,
        });
    }

    async removeProduct(id: string): Promise<estypes.DeleteResponse> {
        return this.es.delete({ index: this.index, id }, { ignore: [404] });
    }

    async search(q: string, category?: string, page = 1, size = 10) {
        const res = await this.es.search<ProductDoc>({
            index: this.index,
            from: (page - 1) * size,
            size,
            query: {
                bool: {
                    must: q
                        ? [{
                            multi_match: {
                                query: q,
                                fields: ['name^3', 'description'], // name is 3x more important
                                fuzziness: 'AUTO',                  // tolerates typos
                            },
                        }]
                        : [{ match_all: {} }],
                    filter: category ? [{ term: { category } }] : [],
                },
            },
        });

        return {
            total: (res.hits.total as any)?.value ?? 0,
            items: res.hits.hits.map((h) => ({ ...h._source, score: h._score })),
        };
    }
}