import { ParsedQuery, QueryResult, DataSourceType } from '../types';
import { DataSourceManager } from '../datasources/DataSourceFactory';
import { QueryPlan, QueryRoute } from '../sql/QueryAdapter';
import { CrossDatabaseJoinProcessor } from '../sql/CrossDatabaseJoinProcessor';
import { QueryOptimizer } from './QueryOptimizer';
import { v4 as uuidv4 } from 'uuid';

export interface ExecutionResult {
  queryId: string;
  results: Map<string, QueryResult>;
  finalResult: QueryResult;
  executionTime: number;
  cached: boolean;
}

export class QueryRouter {
  private dataSourceManager: DataSourceManager;
  private joinProcessor: CrossDatabaseJoinProcessor;
  private queryOptimizer: QueryOptimizer;
  private runningQueries: Map<string, AbortController> = new Map();

  constructor(
    dataSourceManager: DataSourceManager,
    queryOptimizer: QueryOptimizer
  ) {
    this.dataSourceManager = dataSourceManager;
    this.queryOptimizer = queryOptimizer;
    this.joinProcessor = new CrossDatabaseJoinProcessor();
  }

  async execute(
    plan: QueryPlan,
    options: {
      timeout: number;
      cacheKey?: string;
      useCache: boolean;
    }
  ): Promise<ExecutionResult> {
    const queryId = uuidv4();
    const startTime = Date.now();
    const abortController = new AbortController();
    this.runningQueries.set(queryId, abortController);

    try {
      if (options.useCache && options.cacheKey) {
        const cached = this.queryOptimizer.getCache().get(options.cacheKey);
        if (cached) {
          return {
            queryId,
            results: new Map(),
            finalResult: { ...cached, cached: true },
            executionTime: Date.now() - startTime,
            cached: true
          };
        }
      }

      const results = new Map<string, QueryResult>();

      if (plan.requiresPostProcessing) {
        const executionPromises = plan.routes.map(route =>
          this.executeRoute(route, options.timeout, abortController.signal)
        );

        const routeResults = await Promise.all(executionPromises);

        for (let i = 0; i < plan.routes.length; i++) {
          results.set(plan.routes[i].dataSourceId, routeResults[i]);
        }

        const finalResult = this.joinProcessor.process(results, plan.postProcessingSteps);
        
        if (options.useCache && options.cacheKey && finalResult.success) {
          this.queryOptimizer.getCache().set(options.cacheKey, finalResult);
        }

        return {
          queryId,
          results,
          finalResult: { ...finalResult, cached: false },
          executionTime: Date.now() - startTime,
          cached: false
        };
      } else {
        const route = plan.routes[0];
        const result = await this.executeRoute(route, options.timeout, abortController.signal);
        results.set(route.dataSourceId, result);

        if (options.useCache && options.cacheKey && result.success) {
          this.queryOptimizer.getCache().set(options.cacheKey, result);
        }

        this.queryOptimizer.recordQueryStats(
          route.dataSourceId,
          route.query.tables.map(t => t.name),
          result.executionTime
        );

        return {
          queryId,
          results,
          finalResult: { ...result, cached: false },
          executionTime: Date.now() - startTime,
          cached: false
        };
      }
    } finally {
      this.runningQueries.delete(queryId);
    }
  }

  private async executeRoute(
    route: QueryRoute,
    timeout: number,
    signal: AbortSignal
  ): Promise<QueryResult> {
    const dataSource = this.dataSourceManager.getDataSource(route.dataSourceId);
    
    if (!dataSource) {
      return {
        success: false,
        error: `Data source not found: ${route.dataSourceId}`,
        executionTime: 0
      };
    }

    if (!dataSource.isConnected()) {
      try {
        await dataSource.connect();
      } catch (error: any) {
        return {
          success: false,
          error: `Failed to connect to data source: ${error.message}`,
          executionTime: 0,
          source: dataSource.getName()
        };
      }
    }

    try {
      return await this.queryOptimizer.withTimeout(
        dataSource.query(route.query),
        timeout,
        `Query on ${dataSource.getName()}`
      );
    } catch (error: any) {
      return {
        success: false,
        error: error.message,
        executionTime: 0,
        source: dataSource.getName()
      };
    }
  }

  async executeParallel(
    routes: QueryRoute[],
    timeout: number
  ): Promise<Map<string, QueryResult>> {
    const results = new Map<string, QueryResult>();
    const promises = routes.map(async route => {
      const result = await this.executeRoute(route, timeout, new AbortController().signal);
      return { route, result };
    });

    const settled = await Promise.allSettled(promises);
    
    for (const s of settled) {
      if (s.status === 'fulfilled') {
        results.set(s.value.route.dataSourceId, s.value.result);
      }
    }

    return results;
  }

  cancelQuery(queryId: string): boolean {
    const controller = this.runningQueries.get(queryId);
    if (controller) {
      controller.abort();
      this.runningQueries.delete(queryId);
      return true;
    }
    return false;
  }

  getRunningQueries(): string[] {
    return Array.from(this.runningQueries.keys());
  }

  async executeNative(
    dataSourceId: string,
    query: string,
    params?: any[]
  ): Promise<any> {
    const dataSource = this.dataSourceManager.getDataSource(dataSourceId);
    if (!dataSource) {
      throw new Error(`Data source not found: ${dataSourceId}`);
    }

    if (!dataSource.isConnected()) {
      await dataSource.connect();
    }

    return dataSource.executeNativeQuery(query, params);
  }

  getDataSourceType(dataSourceId: string): DataSourceType | undefined {
    const ds = this.dataSourceManager.getDataSource(dataSourceId);
    return ds?.getConfig().type;
  }
}
