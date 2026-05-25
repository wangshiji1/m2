import { MongoClient, Db, Collection } from 'mongodb';
import { BaseDataSource } from './BaseDataSource';
import { DataSourceConfig, QueryResult, ParsedQuery, ColumnReference, WhereCondition } from '../types';

export class MongoDBDataSource extends BaseDataSource {
  private client: MongoClient | null = null;
  private db: Db | null = null;

  constructor(config: DataSourceConfig) {
    super(config);
  }

  async connect(): Promise<void> {
    try {
      const authString = this.config.username 
        ? `${encodeURIComponent(this.config.username)}:${encodeURIComponent(this.config.password || '')}@`
        : '';
      const uri = `mongodb://${authString}${this.config.host}:${this.config.port}/${this.config.database}`;
      
      this.client = new MongoClient(uri, this.config.options);
      await this.client.connect();
      this.db = this.client.db(this.config.database);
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
      this.db = null;
      this.connected = false;
    }
  }

  async testConnection(): Promise<boolean> {
    try {
      await this.connect();
      await this.db!.command({ ping: 1 });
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

      const collectionName = parsedQuery.tables[0]?.name;
      if (!collectionName) {
        throw new Error('Collection name is required');
      }

      const pipeline = this.buildAggregationPipeline(parsedQuery);
      const collection = this.db!.collection(collectionName);
      const cursor = collection.aggregate(pipeline);
      const data = await cursor.toArray();
      
      let total = data.length;
      if (parsedQuery.limit) {
        const countPipeline = this.buildCountPipeline(parsedQuery);
        const countResult = await collection.aggregate(countPipeline).toArray();
        total = countResult[0]?.total || 0;
      }

      return {
        success: true,
        data: data.map(doc => this.normalizeDocument(doc)),
        total,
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

  async executeNativeQuery(query: string, params: any[] = []): Promise<any> {
    if (!this.db) {
      await this.connect();
    }
    const parsed = JSON.parse(query);
    const collection = this.db!.collection(parsed.collection);
    if (parsed.aggregate) {
      return await collection.aggregate(parsed.aggregate).toArray();
    } else if (parsed.find) {
      return await collection.find(parsed.find.query || {}, parsed.find.options || {}).toArray();
    }
    return [];
  }

  private buildAggregationPipeline(parsedQuery: ParsedQuery): any[] {
    const pipeline: any[] = [];

    if (parsedQuery.where) {
      pipeline.push({ $match: this.buildMatchCondition(parsedQuery.where) });
    }

    if (parsedQuery.joins && parsedQuery.joins.length > 0) {
      for (const join of parsedQuery.joins) {
        pipeline.push({
          $lookup: {
            from: join.rightTable,
            localField: join.leftColumn,
            foreignField: join.rightColumn,
            as: join.rightTable
          }
        });
        if (join.type === 'INNER') {
          pipeline.push({ $match: { [join.rightTable]: { $ne: [] } } });
        }
        pipeline.push({ $unwind: { path: `$${join.rightTable}`, preserveNullAndEmptyArrays: join.type !== 'INNER' } });
      }
    }

    if (parsedQuery.groupBy && parsedQuery.groupBy.length > 0) {
      const groupStage: any = { _id: {} };
      for (const col of parsedQuery.groupBy) {
        groupStage._id[col] = `$${col}`;
      }
      for (const col of parsedQuery.columns) {
        if (col.function) {
          const func = col.function.toLowerCase();
          if (func === 'count') {
            groupStage[col.alias || col.name] = { $sum: 1 };
          } else if (func === 'sum') {
            groupStage[col.alias || col.name] = { $sum: `$${col.name}` };
          } else if (func === 'avg') {
            groupStage[col.alias || col.name] = { $avg: `$${col.name}` };
          } else if (func === 'max') {
            groupStage[col.alias || col.name] = { $max: `$${col.name}` };
          } else if (func === 'min') {
            groupStage[col.alias || col.name] = { $min: `$${col.name}` };
          }
        }
      }
      pipeline.push({ $group: groupStage });
    }

    if (parsedQuery.columns.length > 0 && !parsedQuery.groupBy) {
      const projectStage: any = { _id: 0 };
      for (const col of parsedQuery.columns) {
        if (col.name !== '*') {
          projectStage[col.alias || col.name] = `$${col.table ? `${col.table}.` : ''}${col.name}`;
        }
      }
      pipeline.push({ $project: projectStage });
    }

    if (parsedQuery.orderBy && parsedQuery.orderBy.length > 0) {
      const sortStage: any = {};
      for (const order of parsedQuery.orderBy) {
        sortStage[order.column] = order.direction === 'ASC' ? 1 : -1;
      }
      pipeline.push({ $sort: sortStage });
    }

    if (parsedQuery.offset) {
      pipeline.push({ $skip: parsedQuery.offset });
    }

    if (parsedQuery.limit) {
      pipeline.push({ $limit: parsedQuery.limit });
    }

    return pipeline;
  }

  private buildCountPipeline(parsedQuery: ParsedQuery): any[] {
    const pipeline: any[] = [];
    
    if (parsedQuery.where) {
      pipeline.push({ $match: this.buildMatchCondition(parsedQuery.where) });
    }
    
    pipeline.push({ $count: 'total' });
    return pipeline;
  }

  private buildMatchCondition(condition: WhereCondition): any {
    if (condition.conditions) {
      const operator = condition.operator === 'AND' ? '$and' : '$or';
      return {
        [operator]: condition.conditions.map(c => this.buildMatchCondition(c))
      };
    }

    const field = typeof condition.left === 'object' && condition.left.name 
      ? condition.left.name 
      : String(condition.left);

    switch (condition.operator) {
      case '=':
        return { [field]: condition.right };
      case '!=':
        return { [field]: { $ne: condition.right } };
      case '>':
        return { [field]: { $gt: condition.right } };
      case '<':
        return { [field]: { $lt: condition.right } };
      case '>=':
        return { [field]: { $gte: condition.right } };
      case '<=':
        return { [field]: { $lte: condition.right } };
      case 'LIKE':
        const pattern = String(condition.right).replace(/%/g, '.*');
        return { [field]: { $regex: pattern, $options: 'i' } };
      case 'IN':
        return { [field]: { $in: Array.isArray(condition.right) ? condition.right : [condition.right] } };
      case 'IS NULL':
        return { [field]: null };
      case 'IS NOT NULL':
        return { [field]: { $ne: null } };
      default:
        return {};
    }
  }

  private normalizeDocument(doc: any): any {
    const normalized: any = {};
    for (const key of Object.keys(doc)) {
      if (key === '_id') {
        normalized.id = doc._id.toString();
      } else if (typeof doc[key] === 'object' && doc[key] !== null && doc[key]._bsontype) {
        normalized[key] = doc[key].toString();
      } else {
        normalized[key] = doc[key];
      }
    }
    return normalized;
  }
}
