import { QueryResult, WhereCondition, JoinCondition, OrderBy, ColumnReference } from '../types';
import { PostProcessingStep } from './QueryAdapter';

export class CrossDatabaseJoinProcessor {
  process(results: Map<string, QueryResult>, steps: PostProcessingStep[]): QueryResult {
    let combinedData: any[] = [];
    let totalExecutionTime = 0;
    const sources: string[] = [];

    for (const [source, result] of results.entries()) {
      if (!result.success) {
        return {
          success: false,
          error: `Query failed on ${source}: ${result.error}`,
          executionTime: totalExecutionTime
        };
      }
      totalExecutionTime += result.executionTime;
      sources.push(result.source || source);
      
      if (combinedData.length === 0) {
        combinedData = result.data?.map(item => ({ ...item, __source: source })) || [];
      }
    }

    for (const step of steps) {
      switch (step.type) {
        case 'join':
          combinedData = this.executeJoin(combinedData, results, step.config);
          break;
        case 'filter':
          combinedData = this.executeFilter(combinedData, step.config.condition);
          break;
        case 'sort':
          combinedData = this.executeSort(combinedData, step.config.orderBy);
          break;
        case 'aggregate':
          combinedData = this.executeAggregate(combinedData, step.config);
          break;
        case 'paginate':
          combinedData = this.executePaginate(combinedData, step.config);
          break;
      }
    }

    return {
      success: true,
      data: combinedData.map(item => {
        const { __source, ...rest } = item;
        return rest;
      }),
      total: combinedData.length,
      executionTime: totalExecutionTime,
      source: sources.join(', ')
    };
  }

  private executeJoin(
    leftData: any[],
    allResults: Map<string, QueryResult>,
    config: any
  ): any[] {
    const rightResult = allResults.get(config.rightSource);
    if (!rightResult?.data) {
      return leftData;
    }

    const rightData = rightResult.data;
    const leftKey = config.leftKey;
    const rightKey = config.rightKey;
    const joinType = config.joinType || 'INNER';
    const rightTable = config.rightTable || 'right';
    const leftTable = config.leftTable || 'left';

    const rightMap = new Map<any, any[]>();
    for (const item of rightData) {
      const key = this.extractJoinKey(item, rightKey, rightTable);
      if (key !== undefined && key !== null) {
        if (!rightMap.has(key)) {
          rightMap.set(key, []);
        }
        rightMap.get(key)!.push(item);
      }
    }

    const result: any[] = [];

    for (const leftItem of leftData) {
      const leftKeyValue = this.extractJoinKey(leftItem, leftKey, leftTable);
      const matchingRights = leftKeyValue !== undefined && leftKeyValue !== null
        ? (rightMap.get(leftKeyValue) || [])
        : [];

      if (matchingRights.length > 0) {
        for (const rightItem of matchingRights) {
          result.push(this.mergeObjects(leftItem, rightItem, rightTable));
        }
      } else if (joinType === 'LEFT' || joinType === 'FULL') {
        result.push({ ...leftItem });
      }
    }

    if (joinType === 'RIGHT' || joinType === 'FULL') {
      const leftKeys = new Set(
        leftData
          .map(item => this.extractJoinKey(item, leftKey, leftTable))
          .filter(k => k !== undefined && k !== null)
      );
      
      for (const rightItem of rightData) {
        const rightKeyValue = this.extractJoinKey(rightItem, rightKey, rightTable);
        if (rightKeyValue !== undefined && rightKeyValue !== null && !leftKeys.has(rightKeyValue)) {
          result.push(this.mergeObjects({}, rightItem, rightTable));
        }
      }
    }

    return result;
  }

  private extractJoinKey(item: any, key: string, tableName: string): any {
    if (item[key] !== undefined && item[key] !== null) {
      return item[key];
    }
    if (item[`${tableName}.${key}`] !== undefined && item[`${tableName}.${key}`] !== null) {
      return item[`${tableName}.${key}`];
    }
    for (const prop of Object.keys(item)) {
      if (prop.endsWith(`.${key}`) && item[prop] !== undefined && item[prop] !== null) {
        return item[prop];
      }
    }
    return undefined;
  }

  private mergeObjects(left: any, right: any, rightPrefix: string): any {
    const merged: any = { ...left };
    
    for (const [key, value] of Object.entries(right)) {
      if (key === '__source') continue;
      
      if (merged[key] !== undefined && merged[key] !== value) {
        merged[`${rightPrefix}.${key}`] = value;
      } else {
        merged[key] = value;
      }
    }
    
    return merged;
  }

  private executeFilter(data: any[], condition: WhereCondition): any[] {
    return data.filter(item => this.evaluateCondition(item, condition));
  }

  private evaluateCondition(item: any, condition: WhereCondition): boolean {
    if (condition.conditions) {
      const results = condition.conditions.map(c => this.evaluateCondition(item, c));
      return condition.operator === 'AND' ? results.every(Boolean) : results.some(Boolean);
    }

    const leftValue = this.getValue(item, condition.left);
    const rightValue = this.getValue(item, condition.right);

    switch (condition.operator) {
      case '=':
        return leftValue === rightValue;
      case '!=':
        return leftValue !== rightValue;
      case '>':
        return leftValue > rightValue;
      case '<':
        return leftValue < rightValue;
      case '>=':
        return leftValue >= rightValue;
      case '<=':
        return leftValue <= rightValue;
      case 'LIKE':
        const pattern = String(rightValue).replace(/%/g, '.*');
        return new RegExp(`^${pattern}$`, 'i').test(String(leftValue));
      case 'IN':
        const values = Array.isArray(condition.right) ? condition.right : [condition.right];
        return values.includes(leftValue);
      case 'IS NULL':
        return leftValue === null || leftValue === undefined;
      case 'IS NOT NULL':
        return leftValue !== null && leftValue !== undefined;
      default:
        return true;
    }
  }

  private getValue(item: any, field: any): any {
    if (field === null || field === undefined) return field;
    if (typeof field === 'object' && field.name) {
      const key = field.table ? `${field.table}.${field.name}` : field.name;
      return item[key] ?? item[field.name];
    }
    return field;
  }

  private executeSort(data: any[], orderBy: OrderBy[]): any[] {
    return [...data].sort((a, b) => {
      for (const order of orderBy) {
        const aVal = a[order.column];
        const bVal = b[order.column];
        
        if (aVal < bVal) return order.direction === 'ASC' ? -1 : 1;
        if (aVal > bVal) return order.direction === 'ASC' ? 1 : -1;
      }
      return 0;
    });
  }

  private executeAggregate(data: any[], config: { groupBy: string[]; columns: ColumnReference[] }): any[] {
    const { groupBy, columns } = config;
    
    const groups = new Map<string, any[]>();
    
    for (const item of data) {
      const key = groupBy.map(g => item[g]).join('|');
      if (!groups.has(key)) {
        groups.set(key, []);
      }
      groups.get(key)!.push(item);
    }

    const result: any[] = [];
    
    for (const [key, items] of groups) {
      const aggregated: any = {};
      
      for (const col of columns) {
        if (col.function) {
          const func = col.function.toLowerCase();
          const values = items.map(i => i[col.name]).filter(v => v !== undefined && v !== null);
          
          switch (func) {
            case 'count':
              aggregated[col.alias || col.name] = values.length;
              break;
            case 'sum':
              aggregated[col.alias || col.name] = values.reduce((a, b) => Number(a) + Number(b), 0);
              break;
            case 'avg':
              aggregated[col.alias || col.name] = values.reduce((a, b) => Number(a) + Number(b), 0) / values.length;
              break;
            case 'max':
              aggregated[col.alias || col.name] = Math.max(...values.map(Number));
              break;
            case 'min':
              aggregated[col.alias || col.name] = Math.min(...values.map(Number));
              break;
          }
        }
      }
      
      const keyParts = key.split('|');
      for (let i = 0; i < groupBy.length; i++) {
        aggregated[groupBy[i]] = keyParts[i];
      }
      
      result.push(aggregated);
    }
    
    return result;
  }

  private executePaginate(data: any[], config: { limit?: number; offset?: number }): any[] {
    const start = config.offset || 0;
    const end = config.limit ? start + config.limit : undefined;
    return data.slice(start, end);
  }

  mergeResults(results: QueryResult[]): QueryResult {
    const failed = results.find(r => !r.success);
    if (failed) {
      return failed;
    }

    return {
      success: true,
      data: results.flatMap(r => r.data || []),
      total: results.reduce((sum, r) => sum + (r.total || 0), 0),
      executionTime: results.reduce((sum, r) => sum + r.executionTime, 0),
      source: results.map(r => r.source).filter(Boolean).join(', ')
    };
  }
}
