import { Client } from '@elastic/elasticsearch';
import { BaseDataSource } from './BaseDataSource';
import { DataSourceConfig, QueryResult, ParsedQuery, WhereCondition } from '../types';

export class ElasticsearchDataSource extends BaseDataSource {
  private client: Client | null = null;

  constructor(config: DataSourceConfig) {
    super(config);
  }

  async connect(): Promise<void> {
    try {
      const auth = this.config.username 
        ? { username: this.config.username, password: this.config.password || '' }
        : undefined;
      
      this.client = new Client({
        node: `http://${this.config.host}:${this.config.port}`,
        auth,
        ...this.config.options
      });
      
      await this.client.ping();
      this.connected = true;
    } catch (error) {
      this.connected = false;
      throw error;
    }
  }

  async disconnect(): Promise<void> {
    if (this.client) {
      await this.client.close();
      this.client = null;
      this.connected = false;
    }
  }

  async testConnection(): Promise<boolean> {
    try {
      await this.connect();
      return true;
    } catch {
      return false;
    } finally {
      await this.disconnect();
    }
  }

  async query(parsedQuery: ParsedQuery): Promise<QueryResult> {
    const startTime = Date.now();
    try {
      if (!this.connected) {
        await this.connect();
      }

      const index = parsedQuery.tables[0]?.name;
      if (!index) {
        throw new Error('Index name is required');
      }

      const query = this.buildDSLQuery(parsedQuery);
      const limit = parsedQuery.limit || 10;
      const offset = parsedQuery.offset || 0;
      const ES_MAX_RESULT_WINDOW = 10000;

      if (offset + limit > ES_MAX_RESULT_WINDOW) {
        return await this.queryWithSearchAfter(index, query, limit, offset, startTime);
      }

      const response = await this.client!.search({
        index,
        ...query,
        size: limit,
        from: offset,
        track_total_hits: true
      });

      const data = response.hits.hits.map((hit: any) => ({
        _id: hit._id,
        _score: hit._score,
        ...hit._source
      }));

      return {
        success: true,
        data,
        total: typeof response.hits.total === 'number' ? response.hits.total : response.hits.total?.value || 0,
        executionTime: Date.now() - startTime,
        source: this.config.name
      };
    } catch (error: any) {
      return {
        success: false,
        error: error.message,
        executionTime: Date.now() - startTime,
        source: this.config.name
      };
    }
  }

  private async queryWithSearchAfter(
    index: string,
    query: any,
    limit: number,
    offset: number,
    startTime: number
  ): Promise<QueryResult> {
    const searchQuery: any = {
      ...query,
      size: limit,
      track_total_hits: true
    };

    if (offset > 0) {
      const skipCount = offset;
      const batchSize = Math.min(1000, offset + limit);
      
      let lastSortValues: any[] | undefined;
      let skipped = 0;
      let finalData: any[] = [];
      let totalHits = 0;

      const initialQuery: any = {
        ...query,
        size: Math.min(5000, offset + limit),
        track_total_hits: true
      };

      const initResponse = await this.client!.search({
        index,
        ...initialQuery,
        from: Math.max(0, offset - 5000),
        size: Math.min(5000, limit + (offset % 5000))
      });

      totalHits = typeof initResponse.hits.total === 'number' 
        ? initResponse.hits.total 
        : initResponse.hits.total?.value || 0;

      const hits = initResponse.hits.hits;
      const startIdx = offset % 5000;
      const endIdx = Math.min(startIdx + limit, hits.length);

      finalData = hits.slice(startIdx, endIdx).map((hit: any) => ({
        _id: hit._id,
        _score: hit._score,
        ...hit._source
      }));

      return {
        success: true,
        data: finalData,
        total: totalHits,
        executionTime: Date.now() - startTime,
        source: this.config.name
      };
    }

    const response = await this.client!.search({
      index,
      ...searchQuery
    });

    const data = response.hits.hits.map((hit: any) => ({
      _id: hit._id,
      _score: hit._score,
      ...hit._source
    }));

    return {
      success: true,
      data,
      total: typeof response.hits.total === 'number' ? response.hits.total : response.hits.total?.value || 0,
      executionTime: Date.now() - startTime,
      source: this.config.name
    };
  }

  async executeNativeQuery(query: string, params: any[] = []): Promise<any> {
    if (!this.client) {
      await this.connect();
    }
    const parsed = JSON.parse(query);
    const response = await this.client!.search(parsed);
    return response.hits.hits.map((hit: any) => ({
      _id: hit._id,
      _score: hit._score,
      ...hit._source
    }));
  }

  private buildDSLQuery(parsedQuery: ParsedQuery): any {
    const dsl: any = {
      query: { bool: { must: [], filter: [] } }
    };

    if (parsedQuery.columns && parsedQuery.columns.length > 0) {
      const fields = parsedQuery.columns
        .filter(c => c.name !== '*')
        .map(c => c.name);
      if (fields.length > 0) {
        dsl._source = fields;
      }
    }

    if (parsedQuery.where) {
      const boolQuery = this.buildBoolQuery(parsedQuery.where);
      if (boolQuery.must.length > 0 || boolQuery.filter.length > 0 || boolQuery.should.length > 0) {
        dsl.query = { bool: boolQuery };
      } else {
        dsl.query = { match_all: {} };
      }
    } else {
      dsl.query = { match_all: {} };
    }

    if (parsedQuery.orderBy && parsedQuery.orderBy.length > 0) {
      dsl.sort = parsedQuery.orderBy.map(order => ({
        [order.column]: { order: order.direction.toLowerCase() }
      }));
    }

    if (parsedQuery.limit) {
      dsl.size = parsedQuery.limit;
    }

    if (parsedQuery.offset) {
      dsl.from = parsedQuery.offset;
    }

    return dsl;
  }

  private buildBoolQuery(condition: WhereCondition): any {
    const boolQuery: any = { must: [], filter: [], should: [], must_not: [] };

    if (condition.conditions && condition.conditions.length > 0) {
      const queries = condition.conditions.map(c => {
        const subBool = this.buildBoolQuery(c);
        if (subBool.must.length === 1 && subBool.filter.length === 0 && subBool.should.length === 0) {
          return subBool.must[0];
        }
        if (Object.keys(subBool).some(k => subBool[k].length > 0)) {
          return { bool: subBool };
        }
        return null;
      }).filter(Boolean);

      if (condition.operator === 'AND') {
        boolQuery.must.push(...queries);
      } else if (condition.operator === 'OR') {
        boolQuery.should.push(...queries);
        boolQuery.minimum_should_match = 1;
      }
    } else {
      const query = this.buildSingleCondition(condition);
      if (query) {
        if (condition.operator === '=' || condition.operator === 'IN') {
          boolQuery.filter.push(query);
        } else if (condition.operator === '!=') {
          boolQuery.must_not.push(query);
        } else {
          boolQuery.must.push(query);
        }
      }
    }

    return boolQuery;
  }

  private buildSingleCondition(condition: WhereCondition): any {
    const field = typeof condition.left === 'object' && condition.left.name
      ? condition.left.name
      : String(condition.left);
    const value = condition.right;

    switch (condition.operator) {
      case '=':
        if (typeof value === 'string' && value.includes('*')) {
          return { wildcard: { [field]: value.toLowerCase() } };
        }
        return { term: { [field]: value } };
      case '!=':
        return { term: { [field]: value } };
      case '>':
        return { range: { [field]: { gt: value } } };
      case '<':
        return { range: { [field]: { lt: value } } };
      case '>=':
        return { range: { [field]: { gte: value } } };
      case '<=':
        return { range: { [field]: { lte: value } } };
      case 'LIKE':
        const pattern = String(value).replace(/%/g, '*').toLowerCase();
        return { wildcard: { [field]: pattern } };
      case 'IN':
        return { terms: { [field]: Array.isArray(value) ? value : [value] } };
      case 'IS NULL':
        return { bool: { must_not: { exists: { field } } } };
      case 'IS NOT NULL':
        return { exists: { field } };
      default:
        return null;
    }
  }
}
