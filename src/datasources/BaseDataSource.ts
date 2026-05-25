import { DataSourceConfig, QueryResult, ParsedQuery } from '../types';

export abstract class BaseDataSource {
  protected config: DataSourceConfig;
  protected connected: boolean = false;

  constructor(config: DataSourceConfig) {
    this.config = config;
  }

  abstract connect(): Promise<void>;
  abstract disconnect(): Promise<void>;
  abstract query(parsedQuery: ParsedQuery): Promise<QueryResult>;
  abstract executeNativeQuery(query: string, params?: any[]): Promise<any>;
  abstract testConnection(): Promise<boolean>;

  isConnected(): boolean {
    return this.connected;
  }

  getConfig(): DataSourceConfig {
    return this.config;
  }

  getId(): string {
    return this.config.id;
  }

  getName(): string {
    return this.config.name;
  }

  getType(): string {
    return this.config.type;
  }
}
