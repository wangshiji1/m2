import { createPool, Pool, RowDataPacket, OkPacket } from 'mysql2/promise';
import { BaseDataSource } from './BaseDataSource';
import { DataSourceConfig, QueryResult, ParsedQuery, ColumnReference } from '../types';

export class MySQLDataSource extends BaseDataSource {
  private pool: Pool | null = null;

  constructor(config: DataSourceConfig) {
    super(config);
  }

  async connect(): Promise<void> {
    try {
      this.pool = createPool({
        host: this.config.host,
        port: this.config.port,
        user: this.config.username,
        password: this.config.password,
        database: this.config.database,
        waitForConnections: true,
        connectionLimit: 10,
        queueLimit: 0,
        ...this.config.options
      });
      
      const connection = await this.pool.getConnection();
      connection.release();
      this.connected = true;
    } catch (error) {
      this.connected = false;
      throw error;
    }
  }

  async disconnect(): Promise<void> {
    if (this.pool) {
      await this.pool.end();
      this.pool = null;
      this.connected = false;
    }
  }

  async testConnection(): Promise<boolean> {
    try {
      await this.connect();
      await this.executeNativeQuery('SELECT 1');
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

      const sql = this.buildSQL(parsedQuery);
      const [rows] = await this.pool!.execute(sql) as [RowDataPacket[], any];
      
      let total = rows.length;
      if (parsedQuery.limit) {
        const countSql = this.buildCountSQL(parsedQuery);
        const [countRows] = await this.pool!.execute(countSql) as [RowDataPacket[], any];
        total = (countRows[0] as any).total;
      }

      return {
        success: true,
        data: rows as any[],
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

  async executeNativeQuery(query: string, params: any[] = [] ): Promise<any> {
    if (!this.pool) {
      await this.connect();
    }
    const [rows] = await this.pool!.execute(query, params);
    return rows;
  }

  private buildSQL(parsedQuery: ParsedQuery): string {
    const columns = parsedQuery.columns.map(c => this.buildColumn(c)).join(', ');
    const tables = parsedQuery.tables.map(t => t.alias ? `${t.name} AS ${t.alias}` : t.name).join(', ');
    
    let sql = `SELECT ${columns} FROM ${tables}`;
    
    if (parsedQuery.joins && parsedQuery.joins.length > 0) {
      sql += ' ' + parsedQuery.joins.map(j => 
        `${j.type} JOIN ${j.rightTable} ON ${j.leftTable}.${j.leftColumn} = ${j.rightTable}.${j.rightColumn}`
      ).join(' ');
    }
    
    if (parsedQuery.where) {
      sql += ` WHERE ${this.buildWhereCondition(parsedQuery.where)}`;
    }
    
    if (parsedQuery.groupBy && parsedQuery.groupBy.length > 0) {
      sql += ` GROUP BY ${parsedQuery.groupBy.join(', ')}`;
    }
    
    if (parsedQuery.having) {
      sql += ` HAVING ${this.buildWhereCondition(parsedQuery.having)}`;
    }
    
    if (parsedQuery.orderBy && parsedQuery.orderBy.length > 0) {
      sql += ` ORDER BY ${parsedQuery.orderBy.map(o => `${o.column} ${o.direction}`).join(', ')}`;
    }
    
    if (parsedQuery.limit) {
      sql += ` LIMIT ${parsedQuery.limit}`;
    }
    
    if (parsedQuery.offset) {
      sql += ` OFFSET ${parsedQuery.offset}`;
    }
    
    return sql;
  }

  private buildCountSQL(parsedQuery: ParsedQuery): string {
    const tables = parsedQuery.tables.map(t => t.name).join(', ');
    let sql = `SELECT COUNT(*) as total FROM ${tables}`;
    
    if (parsedQuery.where) {
      sql += ` WHERE ${this.buildWhereCondition(parsedQuery.where)}`;
    }
    
    return sql;
  }

  private buildColumn(column: ColumnReference): string {
    let col = column.table ? `${column.table}.${column.name}` : column.name;
    if (column.function) {
      col = `${column.function}(${col})`;
    }
    if (column.alias) {
      col += ` AS ${column.alias}`;
    }
    return col;
  }

  private buildWhereCondition(condition: any): string {
    if (condition.conditions) {
      return condition.conditions
        .map((c: any) => `(${this.buildWhereCondition(c)})`)
        .join(` ${condition.operator} `);
    }

    const left = typeof condition.left === 'object' && condition.left.name 
      ? (condition.left.table ? `${condition.left.table}.${condition.left.name}` : condition.left.name)
      : this.escapeValue(condition.left);
    
    const right = condition.right !== undefined 
      ? (typeof condition.right === 'object' && condition.right.name
        ? (condition.right.table ? `${condition.right.table}.${condition.right.name}` : condition.right.name)
        : this.escapeValue(condition.right))
      : '';

    switch (condition.operator) {
      case 'IS NULL':
        return `${left} IS NULL`;
      case 'IS NOT NULL':
        return `${left} IS NOT NULL`;
      case 'IN':
        return `${left} IN (${Array.isArray(condition.right) ? condition.right.map(v => this.escapeValue(v)).join(', ') : condition.right})`;
      default:
        return `${left} ${condition.operator} ${right}`;
    }
  }

  private escapeValue(value: any): string {
    if (typeof value === 'string') {
      return `'${value.replace(/'/g, "''")}'`;
    }
    if (value === null || value === undefined) {
      return 'NULL';
    }
    return String(value);
  }
}
