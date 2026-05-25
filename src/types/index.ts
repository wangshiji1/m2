export enum DataSourceType {
  MYSQL = 'mysql',
  POSTGRESQL = 'postgresql',
  MONGODB = 'mongodb',
  ELASTICSEARCH = 'elasticsearch'
}

export interface DataSourceConfig {
  id: string;
  name: string;
  type: DataSourceType;
  host: string;
  port: number;
  database?: string;
  username?: string;
  password?: string;
  options?: Record<string, any>;
}

export interface QueryRequest {
  sql: string;
  userId?: string;
  timeout?: number;
  cache?: boolean;
  pagination?: {
    page: number;
    pageSize: number;
  };
}

export interface QueryResult {
  success: boolean;
  data?: any[];
  total?: number;
  error?: string;
  executionTime: number;
  source?: string;
  cached?: boolean;
}

export interface ParsedQuery {
  type: 'select' | 'insert' | 'update' | 'delete';
  tables: TableReference[];
  columns: ColumnReference[];
  where?: WhereCondition;
  joins?: JoinCondition[];
  orderBy?: OrderBy[];
  limit?: number;
  offset?: number;
  groupBy?: string[];
  having?: WhereCondition;
}

export interface TableReference {
  name: string;
  alias?: string;
  dataSourceId?: string;
}

export interface ColumnReference {
  name: string;
  alias?: string;
  table?: string;
  function?: string;
}

export interface WhereCondition {
  operator: 'AND' | 'OR' | '=' | '!=' | '>' | '<' | '>=' | '<=' | 'LIKE' | 'IN' | 'IS NULL' | 'IS NOT NULL';
  left?: ColumnReference | any;
  right?: ColumnReference | any;
  conditions?: WhereCondition[];
}

export interface JoinCondition {
  type: 'INNER' | 'LEFT' | 'RIGHT' | 'FULL';
  leftTable: string;
  rightTable: string;
  leftColumn: string;
  rightColumn: string;
}

export interface OrderBy {
  column: string;
  direction: 'ASC' | 'DESC';
}

export interface UserPermission {
  userId: string;
  dataSourceId: string;
  tables: string[];
  permissions: ('read' | 'write')[];
}

export interface CacheConfig {
  enabled: boolean;
  ttl: number;
  maxSize: number;
}

export interface QueryOptimizationConfig {
  cache: CacheConfig;
  defaultTimeout: number;
  maxPageSize: number;
}

export interface CrossDatabaseJoin {
  leftSource: string;
  rightSource: string;
  leftTable: string;
  rightTable: string;
  joinKey: string;
}
