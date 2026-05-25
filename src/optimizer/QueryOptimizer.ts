import { ParsedQuery, QueryRequest, QueryOptimizationConfig, DataSourceType } from '../types';
import { QueryCache } from './QueryCache';
import { DataSourceManager } from '../datasources/DataSourceFactory';
import { QueryPlan, QueryRoute } from '../sql/QueryAdapter';

export interface OptimizedQuery {
  plan: QueryPlan;
  cacheKey?: string;
  useCache: boolean;
  timeout: number;
  pagination: {
    page: number;
    pageSize: number;
    optimized: boolean;
  };
}

export interface QueryRouteScore {
  route: QueryRoute;
  score: number;
  reasons: string[];
}

export class QueryOptimizer {
  private cache: QueryCache;
  private config: QueryOptimizationConfig;
  private dataSourceManager: DataSourceManager;
  private queryStats: Map<string, { count: number; avgTime: number }> = new Map();

  constructor(
    config: QueryOptimizationConfig,
    dataSourceManager: DataSourceManager
  ) {
    this.config = config;
    this.cache = new QueryCache(config.cache);
    this.dataSourceManager = dataSourceManager;
  }

  optimize(request: QueryRequest, parsedQuery: ParsedQuery, plan: QueryPlan): OptimizedQuery {
    const cacheKey = request.cache !== false ? this.cache.generateKey(request.sql) : undefined;
    const useCache = request.cache !== false && this.config.cache.enabled && cacheKey !== undefined;
    
    const timeout = request.timeout || this.config.defaultTimeout;
    
    const pagination = this.optimizePagination(request, parsedQuery);
    
    if (pagination.optimized) {
      parsedQuery.limit = pagination.pageSize;
      parsedQuery.offset = (pagination.page - 1) * pagination.pageSize;
    }

    const scoredRoutes = this.scoreRoutes(plan.routes);
    const optimizedRoutes = this.reorderRoutes(scoredRoutes);
    
    const optimizedPlan = {
      ...plan,
      routes: optimizedRoutes
    };

    this.applyQueryOptimizations(parsedQuery, optimizedPlan);

    return {
      plan: optimizedPlan,
      cacheKey,
      useCache,
      timeout,
      pagination
    };
  }

  private scoreRoutes(routes: QueryRoute[]): QueryRouteScore[] {
    return routes.map(route => {
      const score = this.calculateRouteScore(route);
      return {
        route,
        score: score.total,
        reasons: score.reasons
      };
    }).sort((a, b) => b.score - a.score);
  }

  private calculateRouteScore(route: QueryRoute): { total: number; reasons: string[] } {
    let score = 0;
    const reasons: string[] = [];

    const dataSource = this.dataSourceManager.getDataSource(route.dataSourceId);
    if (dataSource?.isConnected()) {
      score += 30;
      reasons.push('Connection already established');
    }

    const typeScore = this.getDataSourceTypeScore(route.dataSourceType);
    score += typeScore.score;
    reasons.push(...typeScore.reasons);

    const queryType = route.query.type;
    if (this.isOptimizedFor(route.dataSourceType, route.query)) {
      score += 25;
      reasons.push('Optimized for query type');
    }

    const statsKey = `${route.dataSourceId}:${route.query.tables.map(t => t.name).join(',')}`;
    const stats = this.queryStats.get(statsKey);
    if (stats) {
      if (stats.avgTime < 100) {
        score += 15;
        reasons.push('Historically fast query');
      } else if (stats.avgTime > 5000) {
        score -= 10;
        reasons.push('Historically slow query');
      }
    }

    if (route.isCrossDatabase) {
      score -= 20;
      reasons.push('Cross-database query overhead');
    }

    return { total: score, reasons };
  }

  private getDataSourceTypeScore(type: DataSourceType): { total: number; reasons: string[] } {
    const scores: Record<DataSourceType, { total: number; reasons: string[] }> = {
      [DataSourceType.ELASTICSEARCH]: { total: 20, reasons: ['Excellent for text search and aggregations'] },
      [DataSourceType.MONGODB]: { total: 15, reasons: ['Good for document queries'] },
      [DataSourceType.MYSQL]: { total: 15, reasons: ['Good for relational queries'] },
      [DataSourceType.POSTGRESQL]: { total: 18, reasons: ['Excellent for complex queries'] }
    };
    return scores[type] || { total: 0, reasons: [] };
  }

  private isOptimizedFor(type: DataSourceType, query: ParsedQuery): boolean {
    const hasTextSearch = query.where?.operator === 'LIKE';
    const hasAggregation = query.groupBy && query.groupBy.length > 0;
    const hasJoin = query.joins && query.joins.length > 0;
    const hasGeoQuery = false;

    switch (type) {
      case DataSourceType.ELASTICSEARCH:
        return hasTextSearch || hasAggregation;
      case DataSourceType.MONGODB:
        return hasAggregation && !hasJoin;
      case DataSourceType.POSTGRESQL:
        return hasJoin || hasAggregation;
      case DataSourceType.MYSQL:
        return hasJoin && !hasAggregation;
      default:
        return false;
    }
  }

  private reorderRoutes(scored: QueryRouteScore[]): QueryRoute[] {
    return scored.map(s => s.route);
  }

  private optimizePagination(request: QueryRequest, parsedQuery: ParsedQuery): {
    page: number;
    pageSize: number;
    optimized: boolean;
  } {
    let page = request.pagination?.page || 1;
    let pageSize = request.pagination?.pageSize || parsedQuery.limit || 100;
    let optimized = false;

    if (page < 1) page = 1;
    if (pageSize <= 0) pageSize = 100;
    if (pageSize > this.config.maxPageSize) {
      pageSize = this.config.maxPageSize;
      optimized = true;
    }

    if (page > 1000) {
      optimized = true;
    }

    return { page, pageSize, optimized: optimized || !!request.pagination };
  }

  private applyQueryOptimizations(parsedQuery: ParsedQuery, plan: QueryPlan): void {
    if (!plan.requiresPostProcessing && plan.routes.length === 1) {
      const route = plan.routes[0];
      if (route.dataSourceType === DataSourceType.ELASTICSEARCH) {
        if (parsedQuery.where?.operator === 'LIKE') {
          parsedQuery.where.operator = '=';
        }
      }
    }
  }

  async withTimeout<T>(
    promise: Promise<T>,
    timeout: number,
    operation: string
  ): Promise<T> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Query timeout after ${timeout}ms: ${operation}`));
      }, timeout);

      promise.then(result => {
        clearTimeout(timer);
        resolve(result);
      }).catch(error => {
        clearTimeout(timer);
        reject(error);
      });
    });
  }

  getCache(): QueryCache {
    return this.cache;
  }

  recordQueryStats(dataSourceId: string, tables: string[], executionTime: number): void {
    const key = `${dataSourceId}:${tables.join(',')}`;
    const existing = this.queryStats.get(key) || { count: 0, avgTime: 0 };
    
    const newCount = existing.count + 1;
    const newAvg = (existing.avgTime * existing.count + executionTime) / newCount;
    
    this.queryStats.set(key, { count: newCount, avgTime: newAvg });
  }

  getQueryStats(): Array<{ key: string; count: number; avgTime: number }> {
    return Array.from(this.queryStats.entries()).map(([key, value]) => ({
      key,
      ...value
    }));
  }

  async executeWithOptimization<T>(
    fn: () => Promise<T>,
    options: {
      cacheKey?: string;
      useCache: boolean;
      timeout: number;
      operation: string;
    }
  ): Promise<{ result: T; cached: boolean }> {
    if (options.useCache && options.cacheKey) {
      const cached = this.cache.get(options.cacheKey) as unknown as T;
      if (cached) {
        return { result: cached, cached: true };
      }
    }

    const result = await this.withTimeout(fn(), options.timeout, options.operation);

    if (options.useCache && options.cacheKey) {
      this.cache.set(options.cacheKey, result as unknown as QueryResult);
    }

    return { result, cached: false };
  }

  clearCache(): void {
    this.cache.clear();
  }

  invalidateCacheForDataSource(dataSourceId: string): void {
    this.cache.invalidateByDataSource(dataSourceId);
  }
}
