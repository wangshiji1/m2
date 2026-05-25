import { Router, Response } from 'express';
import * as Joi from 'joi';
import { FederatedQueryService } from '../FederatedQueryService';
import { AuthRequest } from '../security/AuthMiddleware';
import { DataSourceConfig, DataSourceType } from '../types';

const dataSourceSchema = Joi.object({
  id: Joi.string().required(),
  name: Joi.string().required(),
  type: Joi.string().valid(...Object.values(DataSourceType)).required(),
  host: Joi.string().required(),
  port: Joi.number().integer().min(1).max(65535).required(),
  database: Joi.string(),
  username: Joi.string(),
  password: Joi.string(),
  options: Joi.object()
});

const updateDataSourceSchema = Joi.object({
  name: Joi.string(),
  host: Joi.string(),
  port: Joi.number().integer().min(1).max(65535),
  database: Joi.string(),
  username: Joi.string(),
  password: Joi.string(),
  options: Joi.object()
});

export function createDataSourceRouter(service: FederatedQueryService): Router {
  const router = Router();
  const authMiddleware = service.getAuthMiddleware();
  const permissionManager = service.getPermissionManager();

  router.get('/',
    authMiddleware.authenticate.bind(authMiddleware),
    (req: AuthRequest, res: Response) => {
      const userId = req.user?.id!;
      const accessibleIds = permissionManager.getAccessibleDataSources(userId);
      
      const allDataSources = service.getDataSourceManager().getAllDataSources();
      const accessible = allDataSources.filter(ds => accessibleIds.includes(ds.getId()));

      res.json({
        success: true,
        dataSources: accessible.map(ds => ({
          id: ds.getId(),
          name: ds.getName(),
          type: ds.getType(),
          connected: ds.isConnected(),
          config: {
            host: ds.getConfig().host,
            port: ds.getConfig().port,
            database: ds.getConfig().database
          }
        }))
      });
    }
  );

  router.get('/:id',
    authMiddleware.authenticate.bind(authMiddleware),
    authMiddleware.requireDataSourcePermission('id', 'read'),
    (req: AuthRequest, res: Response) => {
      const id = req.params.id;
      const ds = service.getDataSourceManager().getDataSource(id);

      if (!ds) {
        res.status(404).json({
          success: false,
          error: 'Data source not found'
        });
        return;
      }

      const userId = req.user?.id!;
      const tables = permissionManager.getAccessibleTables(userId, id);
      const config = ds.getConfig();

      res.json({
        success: true,
        dataSource: {
          id: ds.getId(),
          name: ds.getName(),
          type: ds.getType(),
          connected: ds.isConnected(),
          accessibleTables: tables,
          canAccessAllTables: permissionManager.canAccessAllTables(userId, id),
          config: {
            host: config.host,
            port: config.port,
            database: config.database,
            username: config.username,
            options: config.options
          }
        }
      });
    }
  );

  router.post('/',
    authMiddleware.authenticate.bind(authMiddleware),
    authMiddleware.requireRole('admin'),
    async (req: AuthRequest, res: Response) => {
      try {
        const { error, value } = dataSourceSchema.validate(req.body);
        if (error) {
          res.status(400).json({
            success: false,
            error: error.details[0].message
          });
          return;
        }

        const config: DataSourceConfig = value;

        const existing = service.getDataSourceManager().getDataSource(config.id);
        if (existing) {
          res.status(409).json({
            success: false,
            error: 'Data source with this ID already exists'
          });
          return;
        }

        const connected = await service.testDataSourceConnection(config);
        if (!connected) {
          res.status(400).json({
            success: false,
            error: 'Failed to connect to the data source. Please check your configuration.'
          });
          return;
        }

        await service.addDataSource(config);

        service.recordPermissionAudit(
          req.user?.id!,
          'grant_permission',
          config.id,
          'success'
        );

        res.status(201).json({
          success: true,
          message: 'Data source added successfully',
          dataSource: {
            id: config.id,
            name: config.name,
            type: config.type
          }
        });
      } catch (error: any) {
        res.status(500).json({
          success: false,
          error: 'Failed to add data source: ' + error.message
        });
      }
    }
  );

  router.put('/:id',
    authMiddleware.authenticate.bind(authMiddleware),
    authMiddleware.requireRole('admin'),
    async (req: AuthRequest, res: Response) => {
      try {
        const id = req.params.id;
        const ds = service.getDataSourceManager().getDataSource(id);

        if (!ds) {
          res.status(404).json({
            success: false,
            error: 'Data source not found'
          });
          return;
        }

        const { error, value } = updateDataSourceSchema.validate(req.body);
        if (error) {
          res.status(400).json({
            success: false,
            error: error.details[0].message
          });
          return;
        }

        const currentConfig = ds.getConfig();
        const updatedConfig: DataSourceConfig = {
          ...currentConfig,
          ...value,
          id
        };

        if (value.host || value.port) {
          const connected = await service.testDataSourceConnection(updatedConfig);
          if (!connected) {
            res.status(400).json({
              success: false,
              error: 'Failed to connect with the updated configuration. Please check your settings.'
            });
            return;
          }
        }

        service.removeDataSource(id);
        await service.addDataSource(updatedConfig);

        service.recordPermissionAudit(
          req.user?.id!,
          'grant_permission',
          id,
          'success'
        );

        res.json({
          success: true,
          message: 'Data source updated successfully',
          dataSource: {
            id: updatedConfig.id,
            name: updatedConfig.name,
            type: updatedConfig.type
          }
        });
      } catch (error: any) {
        res.status(500).json({
          success: false,
          error: 'Failed to update data source: ' + error.message
        });
      }
    }
  );

  router.delete('/:id',
    authMiddleware.authenticate.bind(authMiddleware),
    authMiddleware.requireRole('admin'),
    (req: AuthRequest, res: Response) => {
      const id = req.params.id;
      
      const ds = service.getDataSourceManager().getDataSource(id);
      if (!ds) {
        res.status(404).json({
          success: false,
          error: 'Data source not found'
        });
        return;
      }

      service.removeDataSource(id);

      service.recordPermissionAudit(
        req.user?.id!,
        'revoke_permission',
        id,
        'success'
      );

      res.json({
        success: true,
        message: 'Data source removed successfully'
      });
    }
  );

  router.post('/test',
    authMiddleware.authenticate.bind(authMiddleware),
    authMiddleware.requireRole('admin'),
    async (req: AuthRequest, res: Response) => {
      try {
        const { error, value } = dataSourceSchema.validate(req.body);
        if (error) {
          res.status(400).json({
            success: false,
            error: error.details[0].message
          });
          return;
        }

        const connected = await service.testDataSourceConnection(value);

        res.json({
          success: true,
          connected,
          message: connected ? 'Connection successful' : 'Connection failed'
        });
      } catch (error: any) {
        res.json({
          success: true,
          connected: false,
          message: 'Connection failed: ' + error.message
        });
      }
    }
  );

  router.post('/:id/reconnect',
    authMiddleware.authenticate.bind(authMiddleware),
    authMiddleware.requireRole('admin'),
    async (req: AuthRequest, res: Response) => {
      try {
        const id = req.params.id;
        const ds = service.getDataSourceManager().getDataSource(id);

        if (!ds) {
          res.status(404).json({
            success: false,
            error: 'Data source not found'
          });
          return;
        }

        await ds.disconnect();
        await ds.connect();

        res.json({
          success: true,
          message: 'Data source reconnected successfully',
          connected: ds.isConnected()
        });
      } catch (error: any) {
        res.status(500).json({
          success: false,
          error: 'Failed to reconnect: ' + error.message
        });
      }
    }
  );

  router.get('/:id/tables',
    authMiddleware.authenticate.bind(authMiddleware),
    authMiddleware.requireDataSourcePermission('id', 'read'),
    async (req: AuthRequest, res: Response) => {
      try {
        const id = req.params.id;
        const userId = req.user?.id!;
        const ds = service.getDataSourceManager().getDataSource(id);

        if (!ds) {
          res.status(404).json({
            success: false,
            error: 'Data source not found'
          });
          return;
        }

        const accessibleTables = permissionManager.getAccessibleTables(userId, id);
        const canAccessAll = permissionManager.canAccessAllTables(userId, id);

        const config = ds.getConfig();
        const allTables = config.options?.tables || [];

        res.json({
          success: true,
          tables: canAccessAll ? allTables : accessibleTables,
          accessibleTables,
          allTables,
          canAccessAll: canAccessAll
        });
      } catch (error: any) {
        res.status(500).json({
          success: false,
          error: 'Failed to get tables: ' + error.message
        });
      }
    }
  );

  router.post('/:id/tables',
    authMiddleware.authenticate.bind(authMiddleware),
    authMiddleware.requireRole('admin'),
    (req: AuthRequest, res: Response) => {
      const id = req.params.id;
      const { tables } = req.body;

      if (!Array.isArray(tables)) {
        res.status(400).json({
          success: false,
          error: 'Tables must be an array'
        });
        return;
      }

      const ds = service.getDataSourceManager().getDataSource(id);
      if (!ds) {
        res.status(404).json({
          success: false,
          error: 'Data source not found'
        });
        return;
      }

      const config = ds.getConfig();
      config.options = {
        ...config.options,
        tables
      };

      res.json({
        success: true,
        message: 'Tables updated successfully',
        tables
      });
    }
  );

  router.get('/:id/performance',
    authMiddleware.authenticate.bind(authMiddleware),
    authMiddleware.requireRole('admin'),
    (req: AuthRequest, res: Response) => {
      const id = req.params.id;
      const performance = service.getQueryMonitor().getDataSourcePerformance(id);

      res.json({
        success: true,
        dataSourceId: id,
        performance
      });
    }
  );

  return router;
}
