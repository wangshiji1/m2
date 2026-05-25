import * as express from 'express';
import * as winston from 'winston';
import { FederatedQueryService } from './FederatedQueryService';
import { DataSourceConfig, DataSourceType } from './types';
import { createQueryRouter } from './routes/query';
import { createDataSourceRouter } from './routes/datasources';
import { createPermissionRouter } from './routes/permissions';
import { createMonitorRouter } from './routes/monitor';
import { createAuditRouter } from './routes/audit';

const logger = winston.createLogger({
  level: 'info',
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.json()
  ),
  transports: [
    new winston.transports.Console(),
    new winston.transports.File({ filename: 'error.log', level: 'error' }),
    new winston.transports.File({ filename: 'combined.log' })
  ]
});

const defaultDataSources: DataSourceConfig[] = [
];

const serviceConfig = {
  optimization: {
    cache: {
      enabled: true,
      ttl: 5 * 60 * 1000,
      maxSize: 1000
    },
    defaultTimeout: 30000,
    maxPageSize: 1000
  },
  jwtSecret: 'federated-query-service-secret-key-2024',
  monitoring: {
    maxRecords: 10000,
    slowQueryThreshold: 5000,
    enableSlowQueryLog: true
  },
  auditing: {
    maxRecords: 50000,
    alertOnSensitiveOperations: true,
    sensitiveTables: ['users', 'passwords', 'credentials', 'secrets', 'api_keys'],
    maxAlertRecords: 1000
  }
};

async function startServer() {
  const app = express();
  const port = process.env.PORT || 3000;

  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));

  app.use((req, _res, next) => {
    logger.info(`${req.method} ${req.path}`, {
      ip: req.ip,
      userAgent: req.get('User-Agent')
    });
    next();
  });

  const service = new FederatedQueryService(serviceConfig);

  try {
    await service.initialize(defaultDataSources);
    logger.info('Federated Query Service initialized successfully');
  } catch (error) {
    logger.warn('Some data sources failed to connect', { error });
  }

  const permissionManager = service.getPermissionManager();
  permissionManager.grantPermission({
    userId: 'user-001',
    dataSourceId: 'mysql-001',
    tables: ['users', 'orders', 'products'],
    permissions: ['read']
  });

  permissionManager.grantPermission({
    userId: 'user-001',
    dataSourceId: 'mongodb-001',
    tables: ['user_profiles', 'activity_logs'],
    permissions: ['read']
  });

  permissionManager.grantPermission({
    userId: 'viewer-001',
    dataSourceId: 'mysql-001',
    tables: ['users'],
    permissions: ['read']
  });

  app.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'Federated Query Service',
      initialized: service.isInitialized(),
      dataSources: service.getDataSourceManager().size(),
      timestamp: new Date().toISOString()
    });
  });

  app.get('/api/v1/health/detailed', (_req, res) => {
    const dataSources = service.getDataSourceManager().getAllDataSources();
    res.json({
      status: 'ok',
      service: 'Federated Query Service',
      initialized: service.isInitialized(),
      timestamp: new Date().toISOString(),
      dataSources: {
        total: dataSources.length,
        details: dataSources.map(ds => ({
          id: ds.getId(),
          name: ds.getName(),
          type: ds.getType(),
          connected: ds.isConnected()
        }))
      },
      monitoring: service.getQueryMonitor().getStats(),
      audit: service.getQueryAuditor().getAuditSummary()
    });
  });

  app.use('/api/v1/query', createQueryRouter(service));
  app.use('/api/v1/datasources', createDataSourceRouter(service));
  app.use('/api/v1/permissions', createPermissionRouter(service));
  app.use('/api/v1/monitor', createMonitorRouter(service));
  app.use('/api/v1/audit', createAuditRouter(service));

  app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    logger.error('Unhandled error', { error: err.message, stack: err.stack });
    res.status(500).json({
      success: false,
      error: 'Internal server error',
      message: process.env.NODE_ENV === 'development' ? err.message : undefined
    });
  });

  app.use((_req, res) => {
    res.status(404).json({
      success: false,
      error: 'Endpoint not found'
    });
  });

  const server = app.listen(port, () => {
    logger.info(`Federated Query Service running on port ${port}`);
    logger.info('API Endpoints:');
    logger.info('  POST   /api/v1/permissions/token - Get authentication token');
    logger.info('  POST   /api/v1/query/execute - Execute federated query');
    logger.info('  GET    /api/v1/query/parse - Parse SQL query');
    logger.info('  POST   /api/v1/query/explain - Explain query execution plan');
    logger.info('  GET    /api/v1/query/running - List running queries');
    logger.info('  POST   /api/v1/query/cancel/:id - Cancel query');
    logger.info('  GET    /api/v1/datasources - List data sources');
    logger.info('  POST   /api/v1/datasources - Add data source (admin)');
    logger.info('  DELETE /api/v1/datasources/:id - Remove data source (admin)');
    logger.info('  POST   /api/v1/datasources/test - Test connection');
    logger.info('  GET    /api/v1/monitor/recent - Recent query records');
    logger.info('  GET    /api/v1/monitor/report - Performance report');
    logger.info('  GET    /api/v1/monitor/stats - Query statistics');
    logger.info('  GET    /api/v1/audit/recent - Recent audit records');
    logger.info('  GET    /api/v1/audit/alerts - Audit alerts');
    logger.info('  GET    /api/v1/audit/summary - Audit summary');
    logger.info('');
    logger.info('Default credentials:');
    logger.info('  admin/admin - Admin role (full access)');
    logger.info('  user1/user1 - User role (limited access)');
    logger.info('  viewer1/viewer1 - Viewer role (read-only)');
  });

  process.on('SIGTERM', async () => {
    logger.info('SIGTERM received, shutting down gracefully');
    await service.shutdown();
    server.close(() => {
      logger.info('Server closed');
      process.exit(0);
    });
  });

  process.on('SIGINT', async () => {
    logger.info('SIGINT received, shutting down gracefully');
    await service.shutdown();
    server.close(() => {
      logger.info('Server closed');
      process.exit(0);
    });
  });

  return { app, server, service };
}

if (require.main === module) {
  startServer().catch(error => {
    logger.error('Failed to start server', { error });
    process.exit(1);
  });
}

export { startServer, FederatedQueryService };
