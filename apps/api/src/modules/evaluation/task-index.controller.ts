import { Controller, Get, Header, Inject, Injectable, Req } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { requestBaseUrl, type RequestLike } from '../../common/http/request-base-url.js';
import { CatalogService } from '../catalog/catalog.service.js';
import { EvaluationService } from './evaluation.service.js';
import { toTaskIndex, type TaskIndex } from './task-index.js';

/**
 * The index of evaluation tasks (#860): the public task list, with the
 * datasets an anonymous reader may see read by the catalogue's own rule.
 */
@Injectable()
export class TaskIndexService {
  constructor(
    @Inject(EvaluationService) private readonly evaluation: EvaluationService,
    @Inject(CatalogService) private readonly catalog: CatalogService,
  ) {}

  async build(baseUrl: string): Promise<TaskIndex> {
    const tasks = await this.evaluation.listTasks();
    const slugs = [...new Set(tasks.map((t) => t.datasetSlug))];
    const visible = slugs.length > 0 ? await this.catalog.referenceFacts(slugs) : new Map();
    return toTaskIndex(tasks, new Set(visible.keys()), baseUrl);
  }
}

/**
 * `/v2/evaluation/.well-known/task-catalog.json` (#860), next to the dataset
 * index: each task with its Croissant Tasks description and results. Anonymous.
 */
@ApiTags('evaluation')
@Controller({ path: 'evaluation/.well-known', version: '2' })
export class TaskIndexController {
  constructor(@Inject(TaskIndexService) private readonly index: TaskIndexService) {}

  @Get('task-catalog.json')
  @Header('Cache-Control', 'public, max-age=300')
  @ApiOperation({ summary: 'Index of evaluation tasks, for harvesters (#860)' })
  @ApiOkResponse({ description: 'schema.org ItemList of the evaluation tasks.' })
  taskCatalog(@Req() req: RequestLike) {
    return this.index.build(requestBaseUrl(req));
  }
}
