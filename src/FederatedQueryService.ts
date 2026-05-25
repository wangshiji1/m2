import { DataSourceManager } from './datasources/DataSourceFactory';
import { DataSourceConfig, QueryRequest, QueryResult, QueryOptimizationConfig, DataSourceType } from './types';
import { SQLParser } from './sql/SQLParser';
import { QueryAdapter } from './sql/QueryAdapter';
import { QueryOptimizer } from './optimizer/QueryOptimizer';
import { QueryRouter, ExecutionResult } from './optimizer/QueryRouter';
import { PermissionManager } from './security/PermissionManager';
import { AuthMiddleware } from './security/AuthMiddleware';
import { QueryMonitor, QueryRecord, MonitorConfig } from './monitor/QueryMonitor';
import { QueryAuditor, AuditConfig } from './audit/QueryAuditor';

export interface ServiceConfig {
  optimization: QueryOptimizationConfig;
  jwtSecret?: string;
  monitoring?: Partial<MonitorConfig>;
  auditing?: Partial<AuditConfig>;
}

export class FederatedQueryService {
  private dataSourceManager: DataSourceManager;
  private sqlParser: SQLParser;
  private queryAdapter: QueryAdapter;
  private queryOptimizer: QueryOptimizer;
  private queryRouter: QueryRouter;
  private permissionManager: PermissionManager;
  private authMiddleware: AuthMiddleware;
  private queryMonitor: QueryMonitor;
  private queryAuditor: QueryAuditor;
  private initialized: boolean = false;

  constructor(config: ServiceConfig) {
    this.dataSourceManager = new DataSourceManager();
    this.sqlParser = new SQLParser();
    this.queryAdapter = new QueryAdapter(this.dataSourceManager);
    this.queryOptimizer = new QueryOptimizer(config.optimization, this.dataSourceManager);
    this.queryRouter = new QueryRouter(this.dataSourceManager, this.queryOptimizer);
    this.permissionManager = new PermissionManager(this.dataSourceManager);
    this.authMiddleware = new AuthMiddleware(this.permissionManager, config.jwtSecret);
    this.queryMonitor = new QueryMonitor(config.monitoring);
    this.queryAuditor = new QueryAuditor(config.auditing);
  }

  async initialize(dataSources: DataSourceConfig[] = []): Promise<void> {
    for (const config of dataSources) {
      await this.addDataSource(config);
    }
    this.initialized = true;
  }

  async addDataSource(config: DataSourceConfig): Promise<void> {
    await this.dataSourceManager.addDataSource(config);
    
    this.queryAuditor.recordAudit({
      userId: 'system',
      username: 'system',
      userRole: 'admin',
      action: 'add_datasource',
      status: 'success',
      dataSourceId: config.id,
      metadata: { config: { ...config, password: '***' } }
    });
  }

  removeDataSource(id: string): void {
    this.dataSourceManager.removeDataSource(id);
    this.queryOptimizer.invalidateCacheForDataSource(id);
    
    this.queryAuditor.recordAudit({
      userId: 'system',
      username: 'system',
      userRole: 'admin',
      action: 'remove_datasource',
      status: 'success',
      dataSourceId: id
    });
  }

  getDataSourceManager(): DataSourceManager {
    return this.dataSourceManager;
  }

  getSQLParser(): SQLParser {
    return this.sqlParser;
  }

  getQueryAdapter(): QueryAdapter {
    return this.queryAdapter;
  }

  getQueryOptimizer(): QueryOptimizer {
    return this.queryOptimizer;
  }

  getQueryRouter(): QueryRouter {
    return this.queryRouter;
  }

  getPermissionManager(): PermissionManager {
    return this.permissionManager;
  }

  getAuthMiddleware(): AuthMiddleware {
    return this.authMiddleware;
  }

  getQueryMonitor(): QueryMonitor {
    return this.queryMonitor;
  }

  getQueryAuditor(): QueryAuditor {
    return this.queryAuditor;
  }

  async executeQuery(request: QueryRequest, userId?: string): Promise<QueryResult & { queryId?: string; cached?: boolean }> {
    const startTime = Date.now();
    const startDate = new Date();

    try {
      const parsedQuery = this.sqlParser.parse(request.sql);
      const tables = parsedQuery.tables.map(t => t.name);
      const user = userId ? this.permissionManager.getUser(userId) : undefined;

      if (userId) {
        const permissionCheck = this.permissionManager.checkQueryPermission(userId, parsedQuery);
        if (!permissionCheck.allowed) {
          this.queryAuditor.recordAudit({
            userId,
            username: user?.username || 'unknown',
            userRole: user?.role || 'unknown',
            action: 'query',
            status: 'denied',
            sql: request.sql,
            tables,
            errorMessage: permissionCheck.reason || 'Permission denied'
          });

          return {
            success: false,
            error: permissionCheck.reason || 'Permission denied',
            executionTime: Date.now() - startTime,
            missingPermissions: permissionCheck.missingPermissions as any
          };
        }
      }

      const queryPlan = this.queryAdapter.adapt(parsedQuery);
      const dataSourceIds = queryPlan.routes.map(r => r.dataSourceId);
      const dataSourceTypes = queryPlan.routes.map(r => r.dataSourceType);
      const isCrossDatabase = queryPlan.requiresPostProcessing;

      const optimized = this.queryOptimizer.optimize(request, parsedQuery, queryPlan);

      const executionResult = await this.queryRouter.execute(optimized.plan, {
        timeout: optimized.timeout,
        cacheKey: optimized.cacheKey,
        useCache: optimized.useCache
      });

      const executionTime = Date.now() - startTime;
      const result = executionResult.finalResult;
      const status: QueryRecord['status'] = result.success ? 'success' : 'failed';

      const queryRecord: QueryRecord = {
        id: executionResult.queryId,
        userId: userId || 'anonymous',
        sql: request.sql,
        dataSources: dataSourceIds,
        dataSourceTypes,
        status,
        executionTime,
        totalRecords: result.total || result.data?.length || 0,
        error: result.error,
        cached: executionResult.cached,
        crossDatabase: isCrossDatabase,
        startTime: startDate,
        endTime: new Date(),
        tables,
        queryType: parsedQuery.type || 'select'
      };

      this.queryMonitor.recordQuery(queryRecord);

      this.queryAuditor.recordAudit({
        userId: userId || 'anonymous',
        username: user?.username || 'anonymous',
        userRole: user?.role || 'anonymous',
        action: 'query',
        status,
        sql: request.sql,
        tables,
        dataSourceId: dataSourceIds[0],
        executionTime,
        errorMessage: result.error
      });

      return {
        ...result,
        queryId: executionResult.queryId,
        cached: executionResult.cached,
        executionTime
      };
    } catch (error: any) {
      const executionTime = Date.now() - startTime;
      const tables: string[] = [];
      
      try {
        const parsed = this.sqlParser.parse(request.sql);
        tables.push(...parsed.tables.map(t => t.name));
      } catch (_) {}

      const queryRecord: QueryRecord = {
        id: `query_${Date.now()}`,
        userId: userId || 'anonymous',
        sql: request.sql,
        dataSources: [],
        dataSourceTypes: [],
        status: 'failed',
        executionTime,
        totalRecords: 0,
        error: error.message,
        cached: false,
        crossDatabase: false,
        startTime: startDate,
        endTime: new Date(),
        tables,
        queryType: 'unknown'
      };

      this.queryMonitor.recordQuery(queryRecord);

      const user = userId ? this.permissionManager.getUser(userId) : undefined;
      this.queryAuditor.recordAudit({
        userId: userId || 'anonymous',
        username: user?.username || 'anonymous',
        userRole: user?.role || 'anonymous',
        action: 'query',
        status: 'failed',
        sql: request.sql,
        tables,
        executionTime,
        errorMessage: error.message
      });

      return {
        success: false,
        error: error.message,
        executionTime
      };
    }
  }

  async executeQueryWithPermissionCheck(
    request: QueryRequest,
    userId: string
  ): Promise<QueryResult & { queryId?: string; cached?: boolean }> {
    return this.executeQuery(request, userId);
  }

  async executeNativeQuery(
    dataSourceId: string,
    query: string,
    params?: any[],
    userId?: string
  ): Promise<any> {
    if (userId) {
      const permissionCheck = this.permissionManager.checkDataSourcePermission(userId, dataSourceId, 'read');
      if (!permissionCheck.allowed) {
        const user = this.permissionManager.getUser(userId);
        this.queryAuditor.recordAudit({
          userId,
          username: user?.username || 'unknown',
          userRole: user?.role || 'unknown',
          action: 'native_query',
          status: 'denied',
          sql: query,
          dataSourceId,
          errorMessage: permissionCheck.reason || 'Permission denied'
        });
        throw new Error(permissionCheck.reason || 'Permission denied');
      }
    }

    try {
      const result = await this.queryRouter.executeNative(dataSourceId, query, params);
      
      const user = userId ? this.permissionManager.getUser(userId) : undefined;
      this.queryAuditor.recordAudit({
        userId: userId || 'anonymous',
        username: user?.username || 'anonymous',
        userRole: user?.role || 'anonymous',
        action: 'native_query',
        status: 'success',
        sql: query,
        dataSourceId
      });

      return result;
    } catch (error: any) {
      const user = userId ? this.permissionManager.getUser(userId) : undefined;
      this.queryAuditor.recordAudit({
        userId: userId || 'anonymous',
        username: user?.username || 'anonymous',
        userRole: user?.role || 'anonymous',
        action: 'native_query',
        status: 'failed',
        sql: query,
        dataSourceId,
        errorMessage: error.message
      });
      throw error;
    }
  }

  cancelQuery(queryId: string): boolean {
    return this.queryRouter.cancelQuery(queryId);
  }

  getRunningQueries(): string[] {
    return this.queryRouter.getRunningQueries();
  }

  clearCache(): void {
    this.queryOptimizer.clearCache();
    
    this.queryAuditor.recordAudit({
      userId: 'system',
      username: 'system',
      userRole: 'admin',
      action: 'cache_clear',
      status: 'success'
    });
  }

  getCacheStats(): { size: number; maxSize: number; hitRate: number } {
    return this.queryOptimizer.getCache().getStats();
  }

  getQueryStats(): Array<{ key: string; count: number; avgTime: number }> {
    return this.queryOptimizer.getQueryStats();
  }

  async shutdown(): Promise<void> {
    await this.dataSourceManager.disconnectAll();
    this.initialized = false;
  }

  isInitialized(): boolean {
    return this.initialized;
  }

  generateAuthToken(userId: string, username: string, role: string): string {
    return this.authMiddleware.generateToken(userId, username, role);
  }

  async testDataSourceConnection(config: DataSourceConfig): Promise<boolean> {
    const { DataSourceFactory } = await import('./datasources/DataSourceFactory');
    const dataSource = DataSourceFactory.createDataSource(config);
    return dataSource.testConnection();
  }

  recordPermissionAudit(
    userId: string,
    action: 'grant_permission' | 'revoke_permission',
    dataSourceId: string,
    status: 'success' | 'failed',
    tables?: string[]
  ): void {
    const user = this.permissionManager.getUser(userId);
    this.queryAuditor.recordAudit({
      userId,
      username: user?.username || 'unknown',
      userRole: user?.role || 'unknown',
      action,
      status,
      dataSourceId,
      tables
    });
  }
}
