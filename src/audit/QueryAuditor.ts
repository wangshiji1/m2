import { DataSourceType } from '../types';

export interface AuditRecord {
  id: string;
  timestamp: Date;
  userId: string;
  username: string;
  userRole: string;
  action: 'query' | 'native_query' | 'add_datasource' | 'remove_datasource' | 'grant_permission' | 'revoke_permission' | 'login' | 'cache_clear';
  status: 'success' | 'failed' | 'denied';
  sql?: string;
  dataSourceId?: string;
  tables?: string[];
  ip?: string;
  userAgent?: string;
  executionTime?: number;
  errorMessage?: string;
  sensitiveOperation?: boolean;
  alertLevel?: 'info' | 'warning' | 'critical';
  metadata?: Record<string, any>;
}

export interface AuditAlert {
  id: string;
  timestamp: Date;
  level: 'info' | 'warning' | 'critical';
  message: string;
  auditRecordId: string;
  resolved: boolean;
  resolvedAt?: Date;
  resolverUserId?: string;
}

export interface AuditConfig {
  maxRecords: number;
  alertOnSensitiveOperations: boolean;
  sensitiveTables: string[];
  sensitivePatterns: RegExp[];
  maxAlertRecords: number;
}

export class QueryAuditor {
  private records: AuditRecord[] = [];
  private alerts: AuditAlert[] = [];
  private config: AuditConfig;
  private alertCallbacks: Array<(alert: AuditAlert) => void> = [];

  constructor(config?: Partial<AuditConfig>) {
    this.config = {
      maxRecords: config?.maxRecords || 50000,
      alertOnSensitiveOperations: config?.alertOnSensitiveOperations !== false,
      sensitiveTables: config?.sensitiveTables || ['users', 'passwords', 'credentials', 'secrets', 'api_keys'],
      sensitivePatterns: config?.sensitivePatterns || [
        /\b(?:password|secret|token|api_key|credential)\b/i,
        /\b(?:drop|truncate|delete\s+from)\s+(\w+)/i,
        /\b(?:update|insert)\s+(\w+)\b.*\b(?:password|secret)\b/i
      ],
      maxAlertRecords: config?.maxAlertRecords || 1000
    };
  }

  recordAudit(record: Omit<AuditRecord, 'id' | 'timestamp'>): void {
    const auditRecord: AuditRecord = {
      ...record,
      id: this.generateId(),
      timestamp: new Date()
    };

    auditRecord.sensitiveOperation = this.detectSensitiveOperation(auditRecord);

    if (auditRecord.sensitiveOperation && this.config.alertOnSensitiveOperations) {
      const alertLevel = this.determineAlertLevel(auditRecord);
      auditRecord.alertLevel = alertLevel;

      if (alertLevel === 'warning' || alertLevel === 'critical') {
        const alert = this.createAlert(auditRecord);
        this.alerts.unshift(alert);
        
        if (this.alerts.length > this.config.maxAlertRecords) {
          this.alerts = this.alerts.slice(0, this.config.maxAlertRecords);
        }

        this.triggerAlertCallbacks(alert);
      }
    }

    this.records.unshift(auditRecord);

    if (this.records.length > this.config.maxRecords) {
      this.records = this.records.slice(0, this.config.maxRecords);
    }
  }

  private generateId(): string {
    return `audit_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
  }

  private detectSensitiveOperation(record: AuditRecord): boolean {
    if (record.action === 'add_datasource' || record.action === 'remove_datasource') {
      return true;
    }

    if (record.action === 'grant_permission' || record.action === 'revoke_permission') {
      return true;
    }

    if (record.sql) {
      const sqlLower = record.sql.toLowerCase();

      if (this.config.sensitivePatterns.some(pattern => pattern.test(record.sql || ''))) {
        return true;
      }

      for (const table of this.config.sensitiveTables) {
        if (sqlLower.includes(table.toLowerCase())) {
          return true;
        }
      }

      if (sqlLower.includes('drop ') || sqlLower.includes('truncate')) {
        return true;
      }
    }

    if (record.tables) {
      for (const table of record.tables) {
        if (this.config.sensitiveTables.some(t => table.toLowerCase().includes(t.toLowerCase()))) {
          return true;
        }
      }
    }

    return false;
  }

  private determineAlertLevel(record: AuditRecord): 'info' | 'warning' | 'critical' {
    if (record.status === 'denied') {
      return 'warning';
    }

    if (record.sql) {
      const sqlLower = record.sql.toLowerCase();
      
      if (sqlLower.includes('drop ') || sqlLower.includes('truncate')) {
        return 'critical';
      }

      if (sqlLower.includes('delete from') && this.config.sensitiveTables.some(t => sqlLower.includes(t.toLowerCase()))) {
        return 'critical';
      }

      if (sqlLower.includes('update') && this.config.sensitiveTables.some(t => sqlLower.includes(t.toLowerCase()))) {
        return 'warning';
      }
    }

    if (record.action === 'grant_permission' || record.action === 'revoke_permission') {
      return 'warning';
    }

    if (record.tables) {
      for (const table of record.tables) {
        if (this.config.sensitiveTables.some(t => table.toLowerCase().includes(t.toLowerCase()))) {
          return 'warning';
        }
      }
    }

    return 'info';
  }

  private createAlert(record: AuditRecord): AuditAlert {
    const alert: AuditAlert = {
      id: `alert_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      timestamp: record.timestamp,
      level: record.alertLevel || 'info',
      message: this.generateAlertMessage(record),
      auditRecordId: record.id,
      resolved: false
    };

    if (alert.level === 'critical') {
      console.error(`[AUDIT ALERT - CRITICAL] ${alert.message}`);
    } else if (alert.level === 'warning') {
      console.warn(`[AUDIT ALERT - WARNING] ${alert.message}`);
    }

    return alert;
  }

  private generateAlertMessage(record: AuditRecord): string {
    const parts: string[] = [];

    parts.push(`User ${record.username} (${record.userRole})`);
    parts.push(`performed ${record.action}`);
    
    if (record.status === 'denied') {
      parts.push('- ACCESS DENIED');
    }

    if (record.tables && record.tables.length > 0) {
      parts.push(`on tables: [${record.tables.join(', ')}]`);
    }

    if (record.dataSourceId) {
      parts.push(`(data source: ${record.dataSourceId})`);
    }

    if (record.sql) {
      parts.push(`SQL: ${record.sql.substring(0, 150)}${record.sql.length > 150 ? '...' : ''}`);
    }

    if (record.errorMessage) {
      parts.push(`Error: ${record.errorMessage}`);
    }

    return parts.join(' ');
  }

  private triggerAlertCallbacks(alert: AuditAlert): void {
    for (const callback of this.alertCallbacks) {
      try {
        callback(alert);
      } catch (error) {
        console.error('Error in alert callback:', error);
      }
    }
  }

  onAlert(callback: (alert: AuditAlert) => void): void {
    this.alertCallbacks.push(callback);
  }

  getRecentRecords(limit: number = 100): AuditRecord[] {
    return this.records.slice(0, limit);
  }

  getRecordsByUser(userId: string, limit: number = 50): AuditRecord[] {
    return this.records
      .filter(r => r.userId === userId)
      .slice(0, limit);
  }

  getRecordsByAction(action: AuditRecord['action'], limit: number = 50): AuditRecord[] {
    return this.records
      .filter(r => r.action === action)
      .slice(0, limit);
  }

  getSensitiveRecords(limit: number = 50): AuditRecord[] {
    return this.records
      .filter(r => r.sensitiveOperation)
      .slice(0, limit);
  }

  getDeniedRecords(limit: number = 50): AuditRecord[] {
    return this.records
      .filter(r => r.status === 'denied')
      .slice(0, limit);
  }

  getAlerts(limit: number = 50, includeResolved: boolean = false): AuditAlert[] {
    const filtered = includeResolved
      ? this.alerts
      : this.alerts.filter(a => !a.resolved);
    return filtered.slice(0, limit);
  }

  getAlertById(alertId: string): AuditAlert | undefined {
    return this.alerts.find(a => a.id === alertId);
  }

  resolveAlert(alertId: string, resolverUserId: string): boolean {
    const alert = this.alerts.find(a => a.id === alertId);
    if (alert) {
      alert.resolved = true;
      alert.resolvedAt = new Date();
      alert.resolverUserId = resolverUserId;
      return true;
    }
    return false;
  }

  traceQuery(sql: string): AuditRecord[] {
    return this.records.filter(r => 
      r.action === 'query' && r.sql && r.sql.includes(sql)
    );
  }

  traceUserActivity(userId: string, startTime?: Date, endTime?: Date): AuditRecord[] {
    let records = this.records.filter(r => r.userId === userId);
    
    if (startTime) {
      records = records.filter(r => r.timestamp >= startTime);
    }
    if (endTime) {
      records = records.filter(r => r.timestamp <= endTime);
    }
    
    return records;
  }

  getAuditSummary(): {
    totalRecords: number;
    totalAlerts: number;
    unresolvedAlerts: number;
    criticalAlerts: number;
    sensitiveOperations: number;
    deniedAccess: number;
    uniqueUsers: number;
    actionsByType: Record<string, number>;
  } {
    const actionsByType: Record<string, number> = {};
    const uniqueUsers = new Set<string>();

    for (const record of this.records) {
      actionsByType[record.action] = (actionsByType[record.action] || 0) + 1;
      uniqueUsers.add(record.userId);
    }

    return {
      totalRecords: this.records.length,
      totalAlerts: this.alerts.length,
      unresolvedAlerts: this.alerts.filter(a => !a.resolved).length,
      criticalAlerts: this.alerts.filter(a => a.level === 'critical' && !a.resolved).length,
      sensitiveOperations: this.records.filter(r => r.sensitiveOperation).length,
      deniedAccess: this.records.filter(r => r.status === 'denied').length,
      uniqueUsers: uniqueUsers.size,
      actionsByType
    };
  }

  clearRecords(): void {
    this.records = [];
    this.alerts = [];
  }

  getConfig(): AuditConfig {
    return { ...this.config };
  }

  updateConfig(config: Partial<AuditConfig>): void {
    this.config = { ...this.config, ...config };
  }

  addSensitiveTable(table: string): void {
    if (!this.config.sensitiveTables.includes(table)) {
      this.config.sensitiveTables.push(table);
    }
  }

  removeSensitiveTable(table: string): void {
    const index = this.config.sensitiveTables.indexOf(table);
    if (index > -1) {
      this.config.sensitiveTables.splice(index, 1);
    }
  }
}
