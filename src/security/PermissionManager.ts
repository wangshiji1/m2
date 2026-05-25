import { UserPermission, ParsedQuery, TableReference } from '../types';
import { DataSourceManager } from '../datasources/DataSourceFactory';

export interface PermissionCheckResult {
  allowed: boolean;
  reason?: string;
  missingPermissions?: Array<{
    dataSourceId: string;
    table: string;
    requiredPermission: string;
  }>;
}

export interface User {
  id: string;
  username: string;
  role: 'admin' | 'user' | 'viewer';
  permissions: UserPermission[];
}

export class PermissionManager {
  private users: Map<string, User> = new Map();
  private dataSourceManager: DataSourceManager;

  constructor(dataSourceManager: DataSourceManager) {
    this.dataSourceManager = dataSourceManager;
    this.initializeDefaultUsers();
  }

  private initializeDefaultUsers(): void {
    this.addUser({
      id: 'admin-001',
      username: 'admin',
      role: 'admin',
      permissions: []
    });

    this.addUser({
      id: 'user-001',
      username: 'user1',
      role: 'user',
      permissions: []
    });

    this.addUser({
      id: 'viewer-001',
      username: 'viewer1',
      role: 'viewer',
      permissions: []
    });
  }

  addUser(user: User): void {
    this.users.set(user.id, user);
  }

  removeUser(userId: string): boolean {
    return this.users.delete(userId);
  }

  getUser(userId: string): User | undefined {
    return this.users.get(userId);
  }

  getAllUsers(): User[] {
    return Array.from(this.users.values());
  }

  grantPermission(permission: UserPermission): void {
    const user = this.users.get(permission.userId);
    if (!user) {
      throw new Error(`User not found: ${permission.userId}`);
    }

    const existingIndex = user.permissions.findIndex(
      p => p.dataSourceId === permission.dataSourceId
    );

    if (existingIndex >= 0) {
      user.permissions[existingIndex] = permission;
    } else {
      user.permissions.push(permission);
    }
  }

  revokePermission(userId: string, dataSourceId: string): boolean {
    const user = this.users.get(userId);
    if (!user) return false;

    const initialLength = user.permissions.length;
    user.permissions = user.permissions.filter(
      p => p.dataSourceId !== dataSourceId
    );
    return user.permissions.length < initialLength;
  }

  checkQueryPermission(userId: string, parsedQuery: ParsedQuery): PermissionCheckResult {
    const user = this.users.get(userId);
    if (!user) {
      return {
        allowed: false,
        reason: `User not found: ${userId}`
      };
    }

    if (user.role === 'admin') {
      return { allowed: true };
    }

    const requiredPermission = this.getRequiredPermission(parsedQuery);
    const tableDataSourceMap = this.mapTablesToDataSources(parsedQuery.tables);

    if (tableDataSourceMap.size === 0) {
      return {
        allowed: false,
        reason: 'No data sources found for the requested tables. User is not authorized to access any data source.',
        missingPermissions: parsedQuery.tables.map(t => ({
          dataSourceId: 'unknown',
          table: t.name,
          requiredPermission
        }))
      };
    }

    const missingPermissions: Array<{
      dataSourceId: string;
      table: string;
      requiredPermission: string;
    }> = [];

    let hasAnyAccess = false;

    for (const [tableName, dataSourceId] of tableDataSourceMap.entries()) {
      const permission = this.getUserPermissionForDataSource(user, dataSourceId);
      
      if (!permission) {
        missingPermissions.push({
          dataSourceId,
          table: tableName,
          requiredPermission
        });
        continue;
      }

      if (permission.tables.length > 0 && !permission.tables.includes('*') && !permission.tables.includes(tableName)) {
        missingPermissions.push({
          dataSourceId,
          table: tableName,
          requiredPermission
        });
        continue;
      }

      if (!permission.permissions.includes(requiredPermission as any)) {
        missingPermissions.push({
          dataSourceId,
          table: tableName,
          requiredPermission
        });
        continue;
      }

      hasAnyAccess = true;
    }

    if (missingPermissions.length > 0 && !hasAnyAccess) {
      return {
        allowed: false,
        reason: 'Insufficient permissions to access the requested tables',
        missingPermissions
      };
    }

    if (missingPermissions.length > 0 && hasAnyAccess) {
      return {
        allowed: true,
        missingPermissions
      };
    }

    return { allowed: true };
  }

  checkDataSourcePermission(userId: string, dataSourceId: string, requiredPermission: 'read' | 'write' = 'read'): PermissionCheckResult {
    const user = this.users.get(userId);
    if (!user) {
      return {
        allowed: false,
        reason: `User not found: ${userId}`
      };
    }

    if (user.role === 'admin') {
      return { allowed: true };
    }

    const permission = this.getUserPermissionForDataSource(user, dataSourceId);
    if (!permission) {
      return {
        allowed: false,
        reason: `No permissions for data source: ${dataSourceId}`,
        missingPermissions: [{
          dataSourceId,
          table: '*',
          requiredPermission
        }]
      };
    }

    if (!permission.permissions.includes(requiredPermission)) {
      return {
        allowed: false,
        reason: `Missing ${requiredPermission} permission for data source: ${dataSourceId}`,
        missingPermissions: [{
          dataSourceId,
          table: '*',
          requiredPermission
        }]
      };
    }

    return { allowed: true };
  }

  checkTablePermission(userId: string, dataSourceId: string, tableName: string, requiredPermission: 'read' | 'write' = 'read'): PermissionCheckResult {
    const user = this.users.get(userId);
    if (!user) {
      return {
        allowed: false,
        reason: `User not found: ${userId}`
      };
    }

    if (user.role === 'admin') {
      return { allowed: true };
    }

    const permission = this.getUserPermissionForDataSource(user, dataSourceId);
    if (!permission) {
      return {
        allowed: false,
        reason: `No permissions for data source: ${dataSourceId}`,
        missingPermissions: [{
          dataSourceId,
          table: tableName,
          requiredPermission
        }]
      };
    }

    if (permission.tables.length > 0 && !permission.tables.includes('*') && !permission.tables.includes(tableName)) {
      return {
        allowed: false,
        reason: `No permission to access table: ${tableName}`,
        missingPermissions: [{
          dataSourceId,
          table: tableName,
          requiredPermission
        }]
      };
    }

    if (!permission.permissions.includes(requiredPermission)) {
      return {
        allowed: false,
        reason: `Missing ${requiredPermission} permission for table: ${tableName}`,
        missingPermissions: [{
          dataSourceId,
          table: tableName,
          requiredPermission
        }]
      };
    }

    return { allowed: true };
  }

  private getRequiredPermission(parsedQuery: ParsedQuery): 'read' | 'write' {
    switch (parsedQuery.type) {
      case 'select':
        return 'read';
      case 'insert':
      case 'update':
      case 'delete':
        return 'write';
      default:
        return 'read';
    }
  }

  private mapTablesToDataSources(tables: TableReference[]): Map<string, string> {
    const map = new Map<string, string>();

    for (const table of tables) {
      let dataSourceId: string | undefined;

      if (table.dataSourceId) {
        dataSourceId = table.dataSourceId;
      } else {
        const dataSource = this.dataSourceManager.getDataSourceByTable(table.name);
        if (dataSource) {
          dataSourceId = dataSource.getId();
        }
      }

      if (dataSourceId) {
        map.set(table.name, dataSourceId);
      }
    }

    return map;
  }

  private getUserPermissionForDataSource(user: User, dataSourceId: string): UserPermission | undefined {
    return user.permissions.find(p => p.dataSourceId === dataSourceId);
  }

  getUserPermissions(userId: string): UserPermission[] {
    const user = this.users.get(userId);
    return user?.permissions || [];
  }

  getAccessibleDataSources(userId: string): string[] {
    const user = this.users.get(userId);
    if (!user) return [];
    if (user.role === 'admin') {
      return this.dataSourceManager.getAllDataSources().map(ds => ds.getId());
    }
    return user.permissions.map(p => p.dataSourceId);
  }

  getAccessibleTables(userId: string, dataSourceId: string): string[] {
    const user = this.users.get(userId);
    if (!user) return [];
    if (user.role === 'admin') {
      const ds = this.dataSourceManager.getDataSource(dataSourceId);
      return ds?.getConfig().options?.tables || ['*'];
    }

    const permission = user.permissions.find(p => p.dataSourceId === dataSourceId);
    return permission?.tables || [];
  }

  canAccessAllTables(userId: string, dataSourceId: string): boolean {
    const user = this.users.get(userId);
    if (!user) return false;
    if (user.role === 'admin') return true;

    const permission = user.permissions.find(p => p.dataSourceId === dataSourceId);
    return permission?.tables.includes('*') || false;
  }

  validateAndFilterQuery(userId: string, parsedQuery: ParsedQuery): PermissionCheckResult & { filteredQuery?: ParsedQuery } {
    const checkResult = this.checkQueryPermission(userId, parsedQuery);
    if (!checkResult.allowed) {
      return checkResult;
    }

    const user = this.users.get(userId)!;
    if (user.role === 'admin') {
      return { ...checkResult, filteredQuery: parsedQuery };
    }

    const filteredTables = parsedQuery.tables.filter(table => {
      const dataSource = this.dataSourceManager.getDataSourceByTable(table.name);
      if (!dataSource) return false;
      
      const permission = this.getUserPermissionForDataSource(user, dataSource.getId());
      if (!permission) return false;
      
      return permission.tables.includes('*') || permission.tables.includes(table.name);
    });

    if (filteredTables.length !== parsedQuery.tables.length) {
      return {
        allowed: false,
        reason: 'Some tables are not accessible',
        missingPermissions: parsedQuery.tables
          .filter(t => !filteredTables.includes(t))
          .map(t => ({
            dataSourceId: this.dataSourceManager.getDataSourceByTable(t.name)?.getId() || 'unknown',
            table: t.name,
            requiredPermission: this.getRequiredPermission(parsedQuery)
          }))
      };
    }

    return { ...checkResult, filteredQuery: { ...parsedQuery, tables: filteredTables } };
  }
}
