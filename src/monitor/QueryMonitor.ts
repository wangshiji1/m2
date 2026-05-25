import { DataSourceType } from '../types';

export interface QueryRecord {
  id: string;
  userId: string;
  sql: string;
  dataSources: string[];
  dataSourceTypes: DataSourceType[];
  status: 'success' | 'failed' | 'timeout' | 'cancelled';
  executionTime: number;
  totalRecords: number;
  error?: string;
  cached: boolean;
  crossDatabase: boolean;
  startTime: Date;
  endTime: Date;
  tables: string[];
  queryType: 'select' | 'insert' | 'update' | 'delete' | 'unknown';
}

export interface PerformanceReport {
  period: string;
  totalQueries: number;
  successRate: number;
  averageExecutionTime: number;
  p95ExecutionTime: number;
  p99ExecutionTime: number;
  queriesByDataSource: Record<string, { count: number; avgTime: number; successRate: number }>;
  queriesByType: Record<string, number>;
  slowQueries: QueryRecord[];
  failedQueries: QueryRecord[];
  cacheHitRate: number;
  crossDatabaseQueryCount: number;
  crossDatabaseQueryPercentage: number;
  topTables: Array<{ table: string; queryCount: number; avgTime: number }>;
  generatedAt: Date;
}

export interface MonitorConfig {
  maxRecords: number;
  slowQueryThreshold: number;
  enableSlowQueryLog: boolean;
}

export class QueryMonitor {
  private records: QueryRecord[] = [];
  private config: MonitorConfig;
  private stats: {
    totalQueries: number;
    successQueries: number;
    failedQueries: number;
    timeoutQueries: number;
    cancelledQueries: number;
    totalExecutionTime: number;
    cachedQueries: number;
    crossDatabaseQueries: number;
  };

  constructor(config?: Partial<MonitorConfig>) {
    this.config = {
      maxRecords: config?.maxRecords || 10000,
      slowQueryThreshold: config?.slowQueryThreshold || 5000,
      enableSlowQueryLog: config?.enableSlowQueryLog !== false
    };
    this.resetStats();
  }

  private resetStats(): void {
    this.stats = {
      totalQueries: 0,
      successQueries: 0,
      failedQueries: 0,
      timeoutQueries: 0,
      cancelledQueries: 0,
      totalExecutionTime: 0,
      cachedQueries: 0,
      crossDatabaseQueries: 0
    };
  }

  recordQuery(record: QueryRecord): void {
    this.records.unshift(record);

    if (this.records.length > this.config.maxRecords) {
      this.records = this.records.slice(0, this.config.maxRecords);
    }

    this.stats.totalQueries++;
    this.stats.totalExecutionTime += record.executionTime;

    switch (record.status) {
      case 'success':
        this.stats.successQueries++;
        break;
      case 'failed':
        this.stats.failedQueries++;
        break;
      case 'timeout':
        this.stats.timeoutQueries++;
        break;
      case 'cancelled':
        this.stats.cancelledQueries++;
        break;
    }

    if (record.cached) {
      this.stats.cachedQueries++;
    }

    if (record.crossDatabase) {
      this.stats.crossDatabaseQueries++;
    }

    if (this.config.enableSlowQueryLog && record.executionTime > this.config.slowQueryThreshold) {
      console.warn(`[SLOW QUERY] ${record.executionTime}ms - ${record.sql.substring(0, 100)}...`);
    }
  }

  getRecentRecords(limit: number = 100): QueryRecord[] {
    return this.records.slice(0, limit);
  }

  getRecordsByDataSource(dataSourceId: string, limit: number = 50): QueryRecord[] {
    return this.records
      .filter(r => r.dataSources.includes(dataSourceId))
      .slice(0, limit);
  }

  getRecordsByUser(userId: string, limit: number = 50): QueryRecord[] {
    return this.records
      .filter(r => r.userId === userId)
      .slice(0, limit);
  }

  getSlowQueries(threshold?: number, limit: number = 20): QueryRecord[] {
    const t = threshold || this.config.slowQueryThreshold;
    return this.records
      .filter(r => r.executionTime > t)
      .slice(0, limit);
  }

  getFailedQueries(limit: number = 20): QueryRecord[] {
    return this.records
      .filter(r => r.status === 'failed' || r.status === 'timeout')
      .slice(0, limit);
  }

  getStats(): typeof this.stats & { averageExecutionTime: number; successRate: number; cacheHitRate: number } {
    const totalQueries = this.stats.totalQueries || 1;
    return {
      ...this.stats,
      averageExecutionTime: this.stats.totalExecutionTime / totalQueries,
      successRate: (this.stats.successQueries / totalQueries) * 100,
      cacheHitRate: (this.stats.cachedQueries / totalQueries) * 100
    };
  }

  generatePerformanceReport(period: 'hour' | 'day' | 'week' | 'all' = 'all'): PerformanceReport {
    const now = Date.now();
    const periodMs: Record<string, number> = {
      hour: 60 * 60 * 1000,
      day: 24 * 60 * 60 * 1000,
      week: 7 * 24 * 60 * 60 * 1000,
      all: Infinity
    };

    const cutoffTime = now - (periodMs[period] || 0);
    const filteredRecords = period === 'all'
      ? this.records
      : this.records.filter(r => r.startTime.getTime() > cutoffTime);

    if (filteredRecords.length === 0) {
      return {
        period,
        totalQueries: 0,
        successRate: 0,
        averageExecutionTime: 0,
        p95ExecutionTime: 0,
        p99ExecutionTime: 0,
        queriesByDataSource: {},
        queriesByType: {},
        slowQueries: [],
        failedQueries: [],
        cacheHitRate: 0,
        crossDatabaseQueryCount: 0,
        crossDatabaseQueryPercentage: 0,
        topTables: [],
        generatedAt: new Date()
      };
    }

    const executionTimes = filteredRecords.map(r => r.executionTime).sort((a, b) => a - b);
    const p95Index = Math.floor(executionTimes.length * 0.95);
    const p99Index = Math.floor(executionTimes.length * 0.99);

    const queriesByDataSource: Record<string, { count: number; totalTime: number; successCount: number }> = {};
    const queriesByType: Record<string, number> = {};
    const tableStats: Record<string, { count: number; totalTime: number }> = {};

    for (const record of filteredRecords) {
      for (const ds of record.dataSources) {
        if (!queriesByDataSource[ds]) {
          queriesByDataSource[ds] = { count: 0, totalTime: 0, successCount: 0 };
        }
        queriesByDataSource[ds].count++;
        queriesByDataSource[ds].totalTime += record.executionTime;
        if (record.status === 'success') {
          queriesByDataSource[ds].successCount++;
        }
      }

      queriesByType[record.queryType] = (queriesByType[record.queryType] || 0) + 1;

      for (const table of record.tables) {
        if (!tableStats[table]) {
          tableStats[table] = { count: 0, totalTime: 0 };
        }
        tableStats[table].count++;
        tableStats[table].totalTime += record.executionTime;
      }
    }

    const successCount = filteredRecords.filter(r => r.status === 'success').length;
    const cachedCount = filteredRecords.filter(r => r.cached).length;
    const crossDbCount = filteredRecords.filter(r => r.crossDatabase).length;

    const topTables = Object.entries(tableStats)
      .map(([table, stats]) => ({
        table,
        queryCount: stats.count,
        avgTime: stats.totalTime / stats.count
      }))
      .sort((a, b) => b.queryCount - a.queryCount)
      .slice(0, 10);

    return {
      period,
      totalQueries: filteredRecords.length,
      successRate: (successCount / filteredRecords.length) * 100,
      averageExecutionTime: executionTimes.reduce((a, b) => a + b, 0) / executionTimes.length,
      p95ExecutionTime: executionTimes[p95Index] || 0,
      p99ExecutionTime: executionTimes[p99Index] || 0,
      queriesByDataSource: Object.fromEntries(
        Object.entries(queriesByDataSource).map(([ds, stats]) => [
          ds,
          {
            count: stats.count,
            avgTime: stats.totalTime / stats.count,
            successRate: (stats.successCount / stats.count) * 100
          }
        ])
      ),
      queriesByType,
      slowQueries: filteredRecords
        .filter(r => r.executionTime > this.config.slowQueryThreshold)
        .slice(0, 10),
      failedQueries: filteredRecords
        .filter(r => r.status === 'failed' || r.status === 'timeout')
        .slice(0, 10),
      cacheHitRate: (cachedCount / filteredRecords.length) * 100,
      crossDatabaseQueryCount: crossDbCount,
      crossDatabaseQueryPercentage: (crossDbCount / filteredRecords.length) * 100,
      topTables,
      generatedAt: new Date()
    };
  }

  getDataSourcePerformance(dataSourceId: string): {
    dataSourceId: string;
    queryCount: number;
    successRate: number;
    averageExecutionTime: number;
    minExecutionTime: number;
    maxExecutionTime: number;
    errorRate: number;
  } {
    const records = this.records.filter(r => r.dataSources.includes(dataSourceId));
    
    if (records.length === 0) {
      return {
        dataSourceId,
        queryCount: 0,
        successRate: 0,
        averageExecutionTime: 0,
        minExecutionTime: 0,
        maxExecutionTime: 0,
        errorRate: 0
      };
    }

    const times = records.map(r => r.executionTime);
    const successCount = records.filter(r => r.status === 'success').length;
    const errorCount = records.filter(r => r.status === 'failed' || r.status === 'timeout').length;

    return {
      dataSourceId,
      queryCount: records.length,
      successRate: (successCount / records.length) * 100,
      averageExecutionTime: times.reduce((a, b) => a + b, 0) / times.length,
      minExecutionTime: Math.min(...times),
      maxExecutionTime: Math.max(...times),
      errorRate: (errorCount / records.length) * 100
    };
  }

  clearRecords(): void {
    this.records = [];
    this.resetStats();
  }

  getConfig(): MonitorConfig {
    return { ...this.config };
  }

  updateConfig(config: Partial<MonitorConfig>): void {
    this.config = { ...this.config, ...config };
  }
}
