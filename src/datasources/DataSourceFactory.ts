import { BaseDataSource } from './BaseDataSource';
import { MySQLDataSource } from './MySQLDataSource';
import { PostgreSQLDataSource } from './PostgreSQLDataSource';
import { MongoDBDataSource } from './MongoDBDataSource';
import { ElasticsearchDataSource } from './ElasticsearchDataSource';
import { DataSourceConfig, DataSourceType } from '../types';

export class DataSourceFactory {
  static createDataSource(config: DataSourceConfig): BaseDataSource {
    switch (config.type) {
      case DataSourceType.MYSQL:
        return new MySQLDataSource(config);
      case DataSourceType.POSTGRESQL:
        return new PostgreSQLDataSource(config);
      case DataSourceType.MONGODB:
        return new MongoDBDataSource(config);
      case DataSourceType.ELASTICSEARCH:
        return new ElasticsearchDataSource(config);
      default:
        throw new Error(`Unsupported data source type: ${config.type}`);
    }
  }
}

export class DataSourceManager {
  private dataSources: Map<string, BaseDataSource> = new Map();

  async addDataSource(config: DataSourceConfig): Promise<void> {
    const dataSource = DataSourceFactory.createDataSource(config);
    await dataSource.connect();
    this.dataSources.set(config.id, dataSource);
  }

  removeDataSource(id: string): void {
    const dataSource = this.dataSources.get(id);
    if (dataSource) {
      dataSource.disconnect();
      this.dataSources.delete(id);
    }
  }

  getDataSource(id: string): BaseDataSource | undefined {
    return this.dataSources.get(id);
  }

  getAllDataSources(): BaseDataSource[] {
    return Array.from(this.dataSources.values());
  }

  getDataSourceByTable(tableName: string): BaseDataSource | undefined {
    for (const ds of this.dataSources.values()) {
      const config = ds.getConfig();
      if (config.options?.tables?.includes(tableName)) {
        return ds;
      }
    }
    if (this.dataSources.size === 1) {
      return Array.from(this.dataSources.values())[0];
    }
    return undefined;
  }

  async disconnectAll(): Promise<void> {
    for (const ds of this.dataSources.values()) {
      await ds.disconnect();
    }
    this.dataSources.clear();
  }

  size(): number {
    return this.dataSources.size;
  }
}
