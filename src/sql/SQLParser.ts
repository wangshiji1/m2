import { Parser } from 'node-sql-parser';
import { ParsedQuery, TableReference, ColumnReference, WhereCondition, JoinCondition, OrderBy } from '../types';

export class SQLParser {
  private parser: Parser;

  constructor() {
    this.parser = new Parser();
  }

  parse(sql: string): ParsedQuery {
    try {
      const ast = this.parser.astify(sql);
      return this.transformAST(ast as any);
    } catch (error) {
      return this.fallbackParse(sql);
    }
  }

  private transformAST(ast: any): ParsedQuery {
    if (Array.isArray(ast)) {
      ast = ast[0];
    }

    const type = ast.type?.toLowerCase() || 'select';
    if (type !== 'select') {
      throw new Error('Only SELECT queries are supported');
    }

    const tables: TableReference[] = this.extractTables(ast.from);
    const columns: ColumnReference[] = this.extractColumns(ast.columns);
    const where: WhereCondition | undefined = ast.where ? this.extractWhere(ast.where) : undefined;
    const joins: JoinCondition[] = ast.from?.filter((f: any) => f.join).map((j: any) => this.extractJoin(j)) || [];
    const orderBy: OrderBy[] = ast.orderby?.map((o: any) => ({
      column: o.expr.column,
      direction: o.type === 'desc' ? 'DESC' : 'ASC'
    })) || [];

    const limit = ast.limit ? ast.limit.value[1]?.value : undefined;
    const offset = ast.limit ? ast.limit.value[0]?.value : undefined;
    const groupBy = ast.groupby?.map((g: any) => g.column) || [];
    const having = ast.having ? this.extractWhere(ast.having) : undefined;

    return {
      type,
      tables,
      columns,
      where,
      joins,
      orderBy,
      limit,
      offset,
      groupBy,
      having
    };
  }

  private extractTables(fromClause: any[] = []): TableReference[] {
    return fromClause
      .filter((f: any) => !f.join)
      .map((f: any) => ({
        name: f.table,
        alias: f.as
      }));
  }

  private extractColumns(columns: any[] = []): ColumnReference[] {
    return columns.map((col: any) => {
      if (col.expr?.type === 'star') {
        return { name: '*' };
      }
      return {
        name: col.expr?.column || col.expr?.value || '*',
        alias: col.as,
        table: col.expr?.table,
        function: col.expr?.name
      };
    });
  }

  private extractWhere(where: any): WhereCondition {
    if (!where) return {} as WhereCondition;

    if (where.operator && where.left && where.right) {
      const operator = where.operator.toUpperCase();
      if (operator === 'AND' || operator === 'OR') {
        return {
          operator,
          conditions: [this.extractWhere(where.left), this.extractWhere(where.right)]
        };
      }

      return {
        operator: operator as any,
        left: typeof where.left === 'object' && where.left.column
          ? { name: where.left.column, table: where.left.table }
          : where.left?.value ?? where.left,
        right: typeof where.right === 'object' && where.right.column
          ? { name: where.right.column, table: where.right.table }
          : where.right?.value ?? where.right
      };
    }

    if (where.type === 'is null') {
      return {
        operator: 'IS NULL',
        left: { name: where.expr.column, table: where.expr.table }
      };
    }

    if (where.type === 'is not null') {
      return {
        operator: 'IS NOT NULL',
        left: { name: where.expr.column, table: where.expr.table }
      };
    }

    return {} as WhereCondition;
  }

  private extractJoin(join: any): JoinCondition {
    const onClause = join.on;
    return {
      type: join.join?.toUpperCase() || 'INNER',
      leftTable: onClause.left.table,
      rightTable: join.table,
      leftColumn: onClause.left.column,
      rightColumn: onClause.right.column
    };
  }

  private fallbackParse(sql: string): ParsedQuery {
    const upperSql = sql.toUpperCase();
    
    const typeMatch = upperSql.match(/^(SELECT|INSERT|UPDATE|DELETE)/);
    const type = (typeMatch ? typeMatch[1].toLowerCase() : 'select') as any;

    const columnsMatch = sql.match(/SELECT\s+(.+?)\s+FROM/is);
    const columnsStr = columnsMatch ? columnsMatch[1].trim() : '*';
    const columns: ColumnReference[] = columnsStr.split(',').map(c => {
      const trimmed = c.trim();
      const aliasMatch = trimmed.match(/(.+?)\s+AS\s+(.+)/i);
      const funcMatch = trimmed.match(/(\w+)\((.+?)\)/);
      
      if (aliasMatch) {
        return {
          name: aliasMatch[1].trim(),
          alias: aliasMatch[2].trim()
        };
      }
      if (funcMatch) {
        return {
          name: funcMatch[2].trim(),
          function: funcMatch[1].toUpperCase()
        };
      }
      const tableMatch = trimmed.match(/(.+?)\.(.+)/);
      if (tableMatch) {
        return {
          name: tableMatch[2].trim(),
          table: tableMatch[1].trim()
        };
      }
      return { name: trimmed };
    });

    const fromMatch = sql.match(/FROM\s+(.+?)(?:\s+WHERE|\s+JOIN|\s+LEFT|\s+RIGHT|\s+INNER|\s+GROUP|\s+ORDER|\s+LIMIT|$)/is);
    const fromStr = fromMatch ? fromMatch[1].trim() : '';
    const tables: TableReference[] = fromStr.split(',').map(t => {
      const trimmed = t.trim();
      const aliasMatch = trimmed.match(/(.+?)\s+(.+)/);
      if (aliasMatch) {
        return {
          name: aliasMatch[1].trim(),
          alias: aliasMatch[2].trim()
        };
      }
      return { name: trimmed };
    });

    const joins: JoinCondition[] = [];
    const joinRegex = /(INNER|LEFT|RIGHT|FULL)\s+JOIN\s+(.+?)\s+ON\s+(.+?)(?:\s+WHERE|\s+JOIN|\s+GROUP|\s+ORDER|\s+LIMIT|$)/gis;
    let joinMatch;
    while ((joinMatch = joinRegex.exec(sql)) !== null) {
      const onClause = joinMatch[3].trim();
      const onMatch = onClause.match(/(.+?)\.(.+?)\s*=\s*(.+?)\.(.+)/);
      if (onMatch) {
        joins.push({
          type: joinMatch[1].toUpperCase() as any,
          leftTable: onMatch[1].trim(),
          rightTable: joinMatch[2].trim(),
          leftColumn: onMatch[2].trim(),
          rightColumn: onMatch[4].trim()
        });
      }
    }

    let where: WhereCondition | undefined;
    const whereMatch = sql.match(/WHERE\s+(.+?)(?:\s+GROUP|\s+ORDER|\s+LIMIT|$)/is);
    if (whereMatch) {
      where = this.parseWhereCondition(whereMatch[1].trim());
    }

    const orderBy: OrderBy[] = [];
    const orderMatch = sql.match(/ORDER\s+BY\s+(.+?)(?:\s+LIMIT|$)/is);
    if (orderMatch) {
      orderMatch[1].split(',').forEach(o => {
        const trimmed = o.trim();
        const parts = trimmed.split(/\s+/);
        orderBy.push({
          column: parts[0],
          direction: parts[1]?.toUpperCase() === 'DESC' ? 'DESC' : 'ASC'
        });
      });
    }

    let limit: number | undefined;
    let offset: number | undefined;
    const limitMatch = sql.match(/LIMIT\s+(\d+)(?:\s*,\s*(\d+))?/i);
    if (limitMatch) {
      if (limitMatch[2]) {
        offset = parseInt(limitMatch[1]);
        limit = parseInt(limitMatch[2]);
      } else {
        limit = parseInt(limitMatch[1]);
      }
    }

    const groupBy: string[] = [];
    const groupMatch = sql.match(/GROUP\s+BY\s+(.+?)(?:\s+HAVING|\s+ORDER|\s+LIMIT|$)/is);
    if (groupMatch) {
      groupMatch[1].split(',').forEach(g => groupBy.push(g.trim()));
    }

    return {
      type,
      tables,
      columns,
      where,
      joins,
      orderBy,
      limit,
      offset,
      groupBy
    };
  }

  private parseWhereCondition(whereStr: string): WhereCondition {
    const andParts = whereStr.split(/\s+AND\s+/i);
    if (andParts.length > 1) {
      return {
        operator: 'AND',
        conditions: andParts.map(p => this.parseWhereCondition(p.trim()))
      };
    }

    const orParts = whereStr.split(/\s+OR\s+/i);
    if (orParts.length > 1) {
      return {
        operator: 'OR',
        conditions: orParts.map(p => this.parseWhereCondition(p.trim()))
      };
    }

    const isNullMatch = whereStr.match(/(.+?)\s+IS\s+NULL/i);
    if (isNullMatch) {
      return {
        operator: 'IS NULL',
        left: { name: isNullMatch[1].trim() }
      };
    }

    const isNotNullMatch = whereStr.match(/(.+?)\s+IS\s+NOT\s+NULL/i);
    if (isNotNullMatch) {
      return {
        operator: 'IS NOT NULL',
        left: { name: isNotNullMatch[1].trim() }
      };
    }

    const inMatch = whereStr.match(/(.+?)\s+IN\s*\((.+?)\)/i);
    if (inMatch) {
      const values = inMatch[2].split(',').map(v => {
        const trimmed = v.trim();
        if (trimmed.startsWith("'") && trimmed.endsWith("'")) {
          return trimmed.slice(1, -1);
        }
        return isNaN(Number(trimmed)) ? trimmed : Number(trimmed);
      });
      return {
        operator: 'IN',
        left: { name: inMatch[1].trim() },
        right: values
      };
    }

    const likeMatch = whereStr.match(/(.+?)\s+LIKE\s+(.+)/i);
    if (likeMatch) {
      let value = likeMatch[2].trim();
      if (value.startsWith("'") && value.endsWith("'")) {
        value = value.slice(1, -1);
      }
      return {
        operator: 'LIKE',
        left: { name: likeMatch[1].trim() },
        right: value
      };
    }

    const operators = ['>=', '<=', '!=', '>', '<', '='];
    for (const op of operators) {
      const match = whereStr.match(new RegExp(`(.+?)\\s*\\${op}\\s*(.+)`));
      if (match) {
        let left = match[1].trim();
        let right = match[2].trim();

        const leftTableMatch = left.match(/(.+?)\.(.+)/);
        const rightTableMatch = right.match(/(.+?)\.(.+)/);

        if (right.startsWith("'") && right.endsWith("'")) {
          right = right.slice(1, -1);
        } else if (!isNaN(Number(right))) {
          right = Number(right);
        }

        return {
          operator: op as any,
          left: leftTableMatch ? { name: leftTableMatch[2].trim(), table: leftTableMatch[1].trim() } : { name: left },
          right: rightTableMatch ? { name: rightTableMatch[2].trim(), table: rightTableMatch[1].trim() } : right
        };
      }
    }

    return {
      operator: '=',
      left: { name: whereStr }
    };
  }

  toSQL(parsedQuery: ParsedQuery): string {
    const columns = parsedQuery.columns.map(c => {
      let col = c.table ? `${c.table}.${c.name}` : c.name;
      if (c.function) {
        col = `${c.function}(${col})`;
      }
      if (c.alias) {
        col += ` AS ${c.alias}`;
      }
      return col;
    }).join(', ');

    const tables = parsedQuery.tables.map(t => t.alias ? `${t.name} AS ${t.alias}` : t.name).join(', ');

    let sql = `SELECT ${columns} FROM ${tables}`;

    if (parsedQuery.joins && parsedQuery.joins.length > 0) {
      for (const join of parsedQuery.joins) {
        sql += ` ${join.type} JOIN ${join.rightTable} ON ${join.leftTable}.${join.leftColumn} = ${join.rightTable}.${join.rightColumn}`;
      }
    }

    if (parsedQuery.where) {
      sql += ` WHERE ${this.whereToString(parsedQuery.where)}`;
    }

    if (parsedQuery.groupBy && parsedQuery.groupBy.length > 0) {
      sql += ` GROUP BY ${parsedQuery.groupBy.join(', ')}`;
    }

    if (parsedQuery.having) {
      sql += ` HAVING ${this.whereToString(parsedQuery.having)}`;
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

  private whereToString(condition: WhereCondition): string {
    if (condition.conditions) {
      return condition.conditions
        .map(c => `(${this.whereToString(c)})`)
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
