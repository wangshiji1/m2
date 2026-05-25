import { Router, Response } from 'express';
import { FederatedQueryService } from '../FederatedQueryService';
import { AuthRequest } from '../security/AuthMiddleware';

export function createMonitorRouter(service: FederatedQueryService): Router {
  const router = Router();
  const authMiddleware = service.getAuthMiddleware();

  router.get('/recent',
    authMiddleware.authenticate.bind(authMiddleware),
    authMiddleware.requireRole('admin', 'user'),
    (req: AuthRequest, res: Response) => {
      const limit = parseInt(req.query.limit as string) || 100;
      const records = service.getQueryMonitor().getRecentRecords(Math.min(limit, 500));

      res.json({
        success: true,
        records
      });
    }
  );

  router.get('/datasource/:id',
    authMiddleware.authenticate.bind(authMiddleware),
    authMiddleware.requireRole('admin', 'user'),
    (req: AuthRequest, res: Response) => {
      const id = req.params.id;
      const limit = parseInt(req.query.limit as string) || 50;
      const records = service.getQueryMonitor().getRecordsByDataSource(id, Math.min(limit, 200));

      res.json({
        success: true,
        dataSourceId: id,
        records
      });
    }
  );

  router.get('/user/:userId',
    authMiddleware.authenticate.bind(authMiddleware),
    authMiddleware.requireRole('admin'),
    (req: AuthRequest, res: Response) => {
      const userId = req.params.userId;
      const limit = parseInt(req.query.limit as string) || 50;
      const records = service.getQueryMonitor().getRecordsByUser(userId, Math.min(limit, 200));

      res.json({
        success: true,
        userId,
        records
      });
    }
  );

  router.get('/slow',
    authMiddleware.authenticate.bind(authMiddleware),
    authMiddleware.requireRole('admin'),
    (req: AuthRequest, res: Response) => {
      const threshold = parseInt(req.query.threshold as string) || 5000;
      const limit = parseInt(req.query.limit as string) || 20;
      const records = service.getQueryMonitor().getSlowQueries(threshold, Math.min(limit, 100));

      res.json({
        success: true,
        threshold,
        slowQueries: records
      });
    }
  );

  router.get('/failed',
    authMiddleware.authenticate.bind(authMiddleware),
    authMiddleware.requireRole('admin'),
    (req: AuthRequest, res: Response) => {
      const limit = parseInt(req.query.limit as string) || 20;
      const records = service.getQueryMonitor().getFailedQueries(Math.min(limit, 100));

      res.json({
        success: true,
        failedQueries: records
      });
    }
  );

  router.get('/stats',
    authMiddleware.authenticate.bind(authMiddleware),
    authMiddleware.requireRole('admin'),
    (_req: AuthRequest, res: Response) => {
      const stats = service.getQueryMonitor().getStats();

      res.json({
        success: true,
        stats
      });
    }
  );

  router.get('/report',
    authMiddleware.authenticate.bind(authMiddleware),
    authMiddleware.requireRole('admin'),
    (req: AuthRequest, res: Response) => {
      const period = (req.query.period as 'hour' | 'day' | 'week' | 'all') || 'all';
      const report = service.getQueryMonitor().generatePerformanceReport(period);

      res.json({
        success: true,
        report
      });
    }
  );

  router.get('/datasource/:id/performance',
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

  router.delete('/records',
    authMiddleware.authenticate.bind(authMiddleware),
    authMiddleware.requireRole('admin'),
    (_req: AuthRequest, res: Response) => {
      service.getQueryMonitor().clearRecords();

      res.json({
        success: true,
        message: 'Query monitor records cleared successfully'
      });
    }
  );

  router.put('/config',
    authMiddleware.authenticate.bind(authMiddleware),
    authMiddleware.requireRole('admin'),
    (req: AuthRequest, res: Response) => {
      const config = req.body;
      service.getQueryMonitor().updateConfig(config);

      res.json({
        success: true,
        config: service.getQueryMonitor().getConfig()
      });
    }
  );

  router.get('/config',
    authMiddleware.authenticate.bind(authMiddleware),
    authMiddleware.requireRole('admin'),
    (_req: AuthRequest, res: Response) => {
      res.json({
        success: true,
        config: service.getQueryMonitor().getConfig()
      });
    }
  );

  return router;
}
