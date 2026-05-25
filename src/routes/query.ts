import { Router, Response } from 'express';
import * as Joi from 'joi';
import { FederatedQueryService } from '../FederatedQueryService';
import { AuthRequest } from '../security/AuthMiddleware';
import { QueryRequest } from '../types';

const querySchema = Joi.object({
  sql: Joi.string().required().description('SQL query to execute'),
  timeout: Joi.number().integer().min(100).max(300000).description('Query timeout in milliseconds'),
  cache: Joi.boolean().description('Whether to use query cache'),
  pagination: Joi.object({
    page: Joi.number().integer().min(1),
    pageSize: Joi.number().integer().min(1).max(10000)
  }).description('Pagination options')
});

const nativeQuerySchema = Joi.object({
  dataSourceId: Joi.string().required(),
  query: Joi.string().required(),
  params: Joi.array()
});

export function createQueryRouter(service: FederatedQueryService): Router {
  const router = Router();
  const authMiddleware = service.getAuthMiddleware();

  router.post('/execute',
    authMiddleware.authenticate.bind(authMiddleware),
    async (req: AuthRequest, res: Response) => {
      try {
        const { error, value } = querySchema.validate(req.body);
        if (error) {
          res.status(400).json({
            success: false,
            error: error.details[0].message
          });
          return;
        }

        const request: QueryRequest = value;
        const userId = req.user?.id;

        const result = await service.executeQueryWithPermissionCheck(request, userId!);

        res.json({
          success: true,
          data: result.data,
          total: result.total,
          executionTime: result.executionTime,
          source: result.source,
          cached: result.cached,
          queryId: result.queryId
        });
      } catch (error: any) {
        res.status(500).json({
          success: false,
          error: error.message
        });
      }
    }
  );

  router.post('/native',
    authMiddleware.authenticate.bind(authMiddleware),
    async (req: AuthRequest, res: Response) => {
      try {
        const { error, value } = nativeQuerySchema.validate(req.body);
        if (error) {
          res.status(400).json({
            success: false,
            error: error.details[0].message
          });
          return;
        }

        const userId = req.user?.id;
        const result = await service.executeNativeQuery(
          value.dataSourceId,
          value.query,
          value.params,
          userId
        );

        res.json({
          success: true,
          data: result
        });
      } catch (error: any) {
        res.status(500).json({
          success: false,
          error: error.message
        });
      }
    }
  );

  router.post('/cancel/:queryId',
    authMiddleware.authenticate.bind(authMiddleware),
    (req: AuthRequest, res: Response) => {
      const queryId = req.params.queryId;
      const cancelled = service.cancelQuery(queryId);

      res.json({
        success: true,
        cancelled,
        queryId
      });
    }
  );

  router.get('/running',
    authMiddleware.authenticate.bind(authMiddleware),
    authMiddleware.requireRole('admin', 'user'),
    (_req: AuthRequest, res: Response) => {
      const running = service.getRunningQueries();

      res.json({
        success: true,
        runningQueries: running
      });
    }
  );

  router.get('/parse',
    authMiddleware.authenticate.bind(authMiddleware),
    (req: AuthRequest, res: Response) => {
      const sql = req.query.sql as string;
      if (!sql) {
        res.status(400).json({
          success: false,
          error: 'SQL parameter is required'
        });
        return;
      }

      try {
        const parser = service.getSQLParser();
        const parsed = parser.parse(sql);

        res.json({
          success: true,
          parsedQuery: parsed
        });
      } catch (error: any) {
        res.status(400).json({
          success: false,
          error: 'Failed to parse SQL: ' + error.message
        });
      }
    }
  );

  router.post('/explain',
    authMiddleware.authenticate.bind(authMiddleware),
    async (req: AuthRequest, res: Response) => {
      try {
        const { error, value } = querySchema.validate(req.body);
        if (error) {
          res.status(400).json({
            success: false,
            error: error.details[0].message
          });
          return;
        }

        const parser = service.getSQLParser();
        const adapter = service.getQueryAdapter();
        const optimizer = service.getQueryOptimizer();

        const parsedQuery = parser.parse(value.sql);
        const plan = adapter.adapt(parsedQuery);
        const optimized = optimizer.optimize(value, parsedQuery, plan);

        res.json({
          success: true,
          explanation: {
            parsedQuery,
            queryPlan: plan,
            optimization: {
              useCache: optimized.useCache,
              timeout: optimized.timeout,
              pagination: optimized.pagination,
              routeScores: plan.routes.map(route => {
                const ds = service.getDataSourceManager().getDataSource(route.dataSourceId);
                return {
                  dataSourceId: route.dataSourceId,
                  dataSourceName: ds?.getName(),
                  dataSourceType: ds?.getType(),
                  isCrossDatabase: route.isCrossDatabase
                };
              })
            }
          }
        });
      } catch (error: any) {
        res.status(500).json({
          success: false,
          error: error.message
        });
      }
    }
  );

  router.get('/stats',
    authMiddleware.authenticate.bind(authMiddleware),
    authMiddleware.requireRole('admin'),
    (_req: AuthRequest, res: Response) => {
      const cacheStats = service.getCacheStats();
      const queryStats = service.getQueryStats();

      res.json({
        success: true,
        stats: {
          cache: cacheStats,
          queries: queryStats
        }
      });
    }
  );

  router.post('/cache/clear',
    authMiddleware.authenticate.bind(authMiddleware),
    authMiddleware.requireRole('admin'),
    (_req: AuthRequest, res: Response) => {
      service.clearCache();

      res.json({
        success: true,
        message: 'Cache cleared successfully'
      });
    }
  );

  return router;
}
