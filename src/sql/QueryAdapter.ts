import { ParsedQuery, TableReference, DataSourceType, CrossDatabaseJoin } from '../types';
import { DataSourceManager } from '../datasources/DataSourceFactory';
import { BaseDataSource } from '../datasources/BaseDataSource';
import { MySQLDataSource } from '../datasources/MySQLDataSource';
import { PostgreSQLDataSource } from '../datasources/PostgreSQLDataSource';
import { MongoDBDataSource } from '../datasources/MongoDBDataSource';
import { ElasticsearchDataSource } from '../datasources/ElasticsearchDataSource';

export interface QueryRoute {
  dataSourceId: string;
  dataSourceType: DataSourceType;
  query: ParsedQuery;
  isCrossDatabase: boolean;
  crossJoinInfo?: CrossDatabaseJoin;
}

export interface QueryPlan {
  routes: QueryRoute[];
  requiresPostProcessing: boolean;
  postProcessingSteps: PostProcessingStep[];
}

export interface PostProcessingStep {
  type: 'join' | 'filter' | 'sort' | 'aggregate' | 'paginate';
  config: any;
}

export class QueryAdapter {
  private dataSourceManager: DataSourceManager;

  constructor(dataSourceManager: DataSourceManager) {
    this.dataSourceManager = dataSourceManager;
  }

  adapt(parsedQuery: ParsedQuery): QueryPlan {
    const tableSources = this.mapTablesToDataSources(parsedQuery.tables);
    const uniqueSources = new Set(tableSources.map(t => t.dataSourceId));

    if (uniqueSources.size === 0) {
      throw new Error('No data sources found for the query');
    }

    if (uniqueSources.size === 1) {
      return this.createSingleSourcePlan(parsedQuery, tableSources);
    } else {
      return this.createCrossDatabasePlan(parsedQuery, tableSources);
    }
  }

  private mapTablesToDataSources(tables: TableReference[]): Array<TableReference & { dataSourceId: string; dataSourceType: DataSourceType }> {
    return tables.map(table => {
      let dataSource: BaseDataSource | undefined;

      if (table.dataSourceId) {
        dataSource = this.dataSourceManager.getDataSource(table.dataSourceId);
      }

      if (!dataSource) {
        dataSource = this.dataSourceManager.getDataSourceByTable(table.name);
      }

      if (!dataSource && this.dataSourceManager.size() === 1) {
        dataSource = this.dataSourceManager.getAllDataSources()[0];
      }

      if (!dataSource) {
        throw new Error(`No data source found for table: ${table.name}`);
      }

      return {
        ...table,
        dataSourceId: dataSource.getId(),
        dataSourceType: dataSource.getConfig().type
      };
    });
  }

  private createSingleSourcePlan(
    parsedQuery: ParsedQuery,
    tableSources: Array<TableReference & { dataSourceId: string; dataSourceType: DataSourceType }>
  ): QueryPlan {
    const sourceInfo = tableSources[0];
    const adaptedQuery = this.adaptQueryForDataSource(parsedQuery, sourceInfo.dataSourceType);

    return {
      routes: [{
        dataSourceId: sourceInfo.dataSourceId,
        dataSourceType: sourceInfo.dataSourceType,
        query: adaptedQuery,
        isCrossDatabase: false
      }],
      requiresPostProcessing: false,
      postProcessingSteps: []
    };
  }

  private createCrossDatabasePlan(
    parsedQuery: ParsedQuery,
    tableSources: Array<TableReference & { dataSourceId: string; dataSourceType: DataSourceType }>
  ): QueryPlan {
    const routes: QueryRoute[] = [];
    const postProcessingSteps: PostProcessingStep[] = [];

    const joinInfo = this.analyzeCrossDatabaseJoins(parsedQuery, tableSources);

    const uniqueDataSourceIds = new Map<string, { dataSourceId: string; dataSourceType: DataSourceType; tables: TableReference[] }>();
    for (const ts of tableSources) {
      if (!uniqueDataSourceIds.has(ts.dataSourceId)) {
        uniqueDataSourceIds.set(ts.dataSourceId, {
          dataSourceId: ts.dataSourceId,
          dataSourceType: ts.dataSourceType,
          tables: []
        });
      }
      uniqueDataSourceIds.get(ts.dataSourceId)!.tables.push(ts);
    }

    for (const [, dsInfo] of uniqueDataSourceIds) {
      const sourceQuery = this.createSourceQuery(parsedQuery, dsInfo.tables, dsInfo.dataSourceType);
      routes.push({
        dataSourceId: dsInfo.dataSourceId,
        dataSourceType: dsInfo.dataSourceType,
        query: sourceQuery,
        isCrossDatabase: true,
        crossJoinInfo: joinInfo
      });
    }

    if (parsedQuery.joins && parsedQuery.joins.length > 0) {
      for (const join of parsedQuery.joins) {
        const leftSource = tableSources.find(t => t.name === join.leftTable || t.alias === join.leftTable);
        const rightSource = tableSources.find(t => t.name === join.rightTable || t.alias === join.rightTable);

        if (leftSource && rightSource && leftSource.dataSourceId !== rightSource.dataSourceId) {
          postProcessingSteps.push({
            type: 'join',
            config: {
              joinType: join.type,
              leftKey: join.leftColumn,
              rightKey: join.rightColumn,
              leftSource: leftSource.dataSourceId,
              rightSource: rightSource.dataSourceId,
              leftTable: leftSource.name,
              rightTable: rightSource.name
            }
          });
        }
      }
    }

    if (parsedQuery.where) {
      postProcessingSteps.push({
        type: 'filter',
        config: { condition: parsedQuery.where }
      });
    }

    if (parsedQuery.orderBy && parsedQuery.orderBy.length > 0) {
      postProcessingSteps.push({
        type: 'sort',
        config: { orderBy: parsedQuery.orderBy }
      });
    }

    if (parsedQuery.groupBy && parsedQuery.groupBy.length > 0) {
      postProcessingSteps.push({
        type: 'aggregate',
        config: {
          groupBy: parsedQuery.groupBy,
          columns: parsedQuery.columns
        }
      });
    }

    if (parsedQuery.limit || parsedQuery.offset) {
      postProcessingSteps.push({
        type: 'paginate',
        config: {
          limit: parsedQuery.limit,
          offset: parsedQuery.offset
        }
      });
    }

    return {
      routes,
      requiresPostProcessing: true,
      postProcessingSteps
    };
  }

  private analyzeCrossDatabaseJoins(
    parsedQuery: ParsedQuery,
    tableSources: Array<TableReference & { dataSourceId: string; dataSourceType: DataSourceType }>
  ): CrossDatabaseJoin | undefined {
    if (!parsedQuery.joins || parsedQuery.joins.length === 0) {
      return undefined;
    }

    for (const join of parsedQuery.joins) {
      const leftSource = tableSources.find(t => t.name === join.leftTable || t.alias === join.leftTable);
      const rightSource = tableSources.find(t => t.name === join.rightTable || t.alias === join.rightTable);

      if (leftSource && rightSource && leftSource.dataSourceId !== rightSource.dataSourceId) {
        return {
          leftSource: leftSource.dataSourceId,
          rightSource: rightSource.dataSourceId,
          leftTable: leftSource.name,
          rightTable: rightSource.name,
          joinKey: join.leftColumn
        };
      }
    }

    return undefined;
  }

  private createSourceQuery(
    originalQuery: ParsedQuery,
    sourceTables: TableReference[],
    dataSourceType: DataSourceType
  ): ParsedQuery {
    const tableNames = sourceTables.map(t => t.name);
    const tableAliases = sourceTables.filter(t => t.alias).map(t => t.alias!);

    const relevantColumns = originalQuery.columns.filter(c => {
      if (c.name === '*') return true;
      if (!c.table) return true;
      return tableNames.includes(c.table) || tableAliases.includes(c.table);
    });

    const relevantJoins = originalQuery.joins?.filter(j => 
      (tableNames.includes(j.leftTable) || tableAliases.includes(j.leftTable)) &&
      (tableNames.includes(j.rightTable) || tableAliases.includes(j.rightTable))
    ) || [];

    const query: ParsedQuery = {
      ...originalQuery,
      tables: sourceTables,
      columns: relevantColumns.length > 0 ? relevantColumns : originalQuery.columns,
      joins: relevantJoins,
      limit: undefined,
      offset: undefined
    };

    return this.adaptQueryForDataSource(query, dataSourceType);
  }

  private adaptQueryForDataSource(parsedQuery: ParsedQuery, dataSourceType: DataSourceType): ParsedQuery {
    const adapted = { ...parsedQuery };

    switch (dataSourceType) {
      case DataSourceType.MONGODB:
        adapted.columns = this.normalizeColumnsForMongo(parsedQuery.columns);
        break;
      case DataSourceType.ELASTICSEARCH:
        adapted.columns = this.normalizeColumnsForES(parsedQuery.columns);
        adapted.limit = parsedQuery.limit || 1000;
        break;
      case DataSourceType.MYSQL:
      case DataSourceType.POSTGRESQL:
        break;
    }

    return adapted;
  }

  private normalizeColumnsForMongo(columns: any[]): any[] {
    return columns.map(col => {
      if (col.name === '*') {
        return { name: '*' };
      }
      const name = col.name.replace(/^id$/, '_id');
      return { ...col, name };
    });
  }

  private normalizeColumnsForES(columns: any[]): any[] {
    return columns.map(col => {
      if (col.name === '*') {
        return { name: '*' };
      }
      return col;
    });
  }

  getDataSourceType(dataSourceId: string): DataSourceType | undefined {
    const ds = this.dataSourceManager.getDataSource(dataSourceId);
    return ds?.getConfig().type;
  }
}
