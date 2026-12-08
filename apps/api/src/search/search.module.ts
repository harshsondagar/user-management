import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ElasticsearchModule } from '@nestjs/elasticsearch';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Content } from '../content/entity/content-entity';
import { Season } from '../content/entity/season-entity';
import { Episode } from '../content/entity/episode-entity';
import { ContentSearchService } from './content.search.service';
import { ContentSearchSubscriber, ContentSyncService } from "./content.sync"
import { SearchController } from "./search.controller"

@Module({
    imports: [
        TypeOrmModule.forFeature([Content, Season, Episode]),
        ElasticsearchModule.registerAsync({
            imports: [ConfigModule],
            inject: [ConfigService],
            useFactory: (config: ConfigService) => ({
                node: config.get<string>('ELASTICSEARCH_NODE', 'http://localhost:9200'),
                // production: auth: { apiKey: config.get('ELASTICSEARCH_API_KEY') },
            }),
        }),
    ],
    controllers: [SearchController],
    providers: [ContentSearchService, ContentSyncService, ContentSearchSubscriber],
    exports: [ContentSearchService],
})
export class SearchModule { }