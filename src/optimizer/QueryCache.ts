import { LRUCache } from 'lru-cache';
import { QueryResult, CacheConfig } from '../types';
import { createHash } from 'crypto';

export class QueryCache {
  private cache: LRUCache<string, QueryResult>;
  private config: CacheConfig;

  constructor(config: CacheConfig) {
    this.config = config;
    this.cache = new LRUCache<string, QueryResult>({
      max: config.maxSize,
      ttl: config.ttl
    });
  }

  generateKey(sql: string, params?: Record<string, any>): string {
    const key = JSON.stringify({ sql, params });
    return createHash('sha256').update(key).digest('hex');
  }

  get(key: string): QueryResult | undefined {
    if (!this.config.enabled) return undefined;
    return this.cache.get(key);
  }

  set(key: string, result: QueryResult): void {
    if (!this.config.enabled) return;
    if (result.success) {
      this.cache.set(key, result);
    }
  }

  delete(key: string): void {
    this.cache.delete(key);
  }

  clear(): void {
    this.cache.clear();
  }

  has(key: string): boolean {
    if (!this.config.enabled) return false;
    return this.cache.has(key);
  }

  size(): number {
    return this.cache.size;
  }

  getStats(): { size: number; maxSize: number; hitRate: number } {
    return {
      size: this.cache.size,
      maxSize: this.config.maxSize,
      hitRate: 0
    };
  }

  invalidateByDataSource(dataSourceId: string): void {
    const keysToDelete: string[] = [];
    for (const [key, value] of this.cache.entries()) {
      if (value.source?.includes(dataSourceId)) {
        keysToDelete.push(key);
      }
    }
    for (const key of keysToDelete) {
      this.cache.delete(key);
    }
  }

  invalidateByTable(tableName: string): void {
    const keysToDelete: string[] = [];
    for (const [key] of this.cache.entries()) {
      if (key.includes(tableName)) {
        keysToDelete.push(key);
      }
    }
    for (const key of keysToDelete) {
      this.cache.delete(key);
    }
  }
}
