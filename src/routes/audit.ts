import { Router, Response } from 'express';
import { FederatedQueryService } from '../FederatedQueryService';
import { AuthRequest } from '../security/AuthMiddleware';

export function createAuditRouter(service: FederatedQueryService): Router {
  const router = Router();
  const authMiddleware = service.getAuthMiddleware();

  router.get('/recent',
    authMiddleware.authenticate.bind(authMiddleware),
    authMiddleware.requireRole('admin'),
    (req: AuthRequest, res: Response) => {
      const limit = parseInt(req.query.limit as string) || 100;
      const records = service.getQueryAuditor().getRecentRecords(Math.min(limit, 500));

      res.json({
        success: true,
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
      const records = service.getQueryAuditor().getRecordsByUser(userId, Math.min(limit, 200));

      res.json({
        success: true,
        userId,
        records
      });
    }
  );

  router.get('/action/:action',
    authMiddleware.authenticate.bind(authMiddleware),
    authMiddleware.requireRole('admin'),
    (req: AuthRequest, res: Response) => {
      const action = req.params.action as any;
      const limit = parseInt(req.query.limit as string) || 50;
      const records = service.getQueryAuditor().getRecordsByAction(action, Math.min(limit, 200));

      res.json({
        success: true,
        action,
        records
      });
    }
  );

  router.get('/sensitive',
    authMiddleware.authenticate.bind(authMiddleware),
    authMiddleware.requireRole('admin'),
    (req: AuthRequest, res: Response) => {
      const limit = parseInt(req.query.limit as string) || 50;
      const records = service.getQueryAuditor().getSensitiveRecords(Math.min(limit, 200));

      res.json({
        success: true,
        sensitiveRecords: records
      });
    }
  );

  router.get('/denied',
    authMiddleware.authenticate.bind(authMiddleware),
    authMiddleware.requireRole('admin'),
    (req: AuthRequest, res: Response) => {
      const limit = parseInt(req.query.limit as string) || 50;
      const records = service.getQueryAuditor().getDeniedRecords(Math.min(limit, 200));

      res.json({
        success: true,
        deniedRecords: records
      });
    }
  );

  router.get('/trace',
    authMiddleware.authenticate.bind(authMiddleware),
    authMiddleware.requireRole('admin'),
    (req: AuthRequest, res: Response) => {
      const sql = req.query.sql as string;
      if (!sql) {
        res.status(400).json({
          success: false,
          error: 'SQL parameter is required for tracing'
        });
        return;
      }

      const records = service.getQueryAuditor().traceQuery(sql);

      res.json({
        success: true,
        traceResults: records,
        query: sql
      });
    }
  );

  router.get('/user/:userId/activity',
    authMiddleware.authenticate.bind(authMiddleware),
    authMiddleware.requireRole('admin'),
    (req: AuthRequest, res: Response) => {
      const userId = req.params.userId;
      const startTime = req.query.startTime ? new Date(req.query.startTime as string) : undefined;
      const endTime = req.query.endTime ? new Date(req.query.endTime as string) : undefined;
      
      const activity = service.getQueryAuditor().traceUserActivity(userId, startTime, endTime);

      res.json({
        success: true,
        userId,
        activity
      });
    }
  );

  router.get('/alerts',
    authMiddleware.authenticate.bind(authMiddleware),
    authMiddleware.requireRole('admin'),
    (req: AuthRequest, res: Response) => {
      const limit = parseInt(req.query.limit as string) || 50;
      const includeResolved = req.query.includeResolved === 'true';
      const alerts = service.getQueryAuditor().getAlerts(Math.min(limit, 200), includeResolved);

      res.json({
        success: true,
        alerts
      });
    }
  );

  router.get('/alerts/:alertId',
    authMiddleware.authenticate.bind(authMiddleware),
    authMiddleware.requireRole('admin'),
    (req: AuthRequest, res: Response) => {
      const alertId = req.params.alertId;
      const alert = service.getQueryAuditor().getAlertById(alertId);

      if (!alert) {
        res.status(404).json({
          success: false,
          error: 'Alert not found'
        });
        return;
      }

      res.json({
        success: true,
        alert
      });
    }
  );

  router.post('/alerts/:alertId/resolve',
    authMiddleware.authenticate.bind(authMiddleware),
    authMiddleware.requireRole('admin'),
    (req: AuthRequest, res: Response) => {
      const alertId = req.params.alertId;
      const userId = req.user?.id!;
      const resolved = service.getQueryAuditor().resolveAlert(alertId, userId);

      res.json({
        success: true,
        resolved,
        alertId
      });
    }
  );

  router.get('/summary',
    authMiddleware.authenticate.bind(authMiddleware),
    authMiddleware.requireRole('admin'),
    (_req: AuthRequest, res: Response) => {
      const summary = service.getQueryAuditor().getAuditSummary();

      res.json({
        success: true,
        summary
      });
    }
  );

  router.delete('/records',
    authMiddleware.authenticate.bind(authMiddleware),
    authMiddleware.requireRole('admin'),
    (_req: AuthRequest, res: Response) => {
      service.getQueryAuditor().clearRecords();

      res.json({
        success: true,
        message: 'Audit records cleared successfully'
      });
    }
  );

  router.put('/config',
    authMiddleware.authenticate.bind(authMiddleware),
    authMiddleware.requireRole('admin'),
    (req: AuthRequest, res: Response) => {
      const config = req.body;
      service.getQueryAuditor().updateConfig(config);

      res.json({
        success: true,
        config: service.getQueryAuditor().getConfig()
      });
    }
  );

  router.get('/config',
    authMiddleware.authenticate.bind(authMiddleware),
    authMiddleware.requireRole('admin'),
    (_req: AuthRequest, res: Response) => {
      res.json({
        success: true,
        config: service.getQueryAuditor().getConfig()
      });
    }
  );

  router.post('/sensitive-tables',
    authMiddleware.authenticate.bind(authMiddleware),
    authMiddleware.requireRole('admin'),
    (req: AuthRequest, res: Response) => {
      const { table } = req.body;
      if (!table) {
        res.status(400).json({
          success: false,
          error: 'Table name is required'
        });
        return;
      }

      service.getQueryAuditor().addSensitiveTable(table);

      res.json({
        success: true,
        message: `Table ${table} added to sensitive tables`,
        config: service.getQueryAuditor().getConfig()
      });
    }
  );

  router.delete('/sensitive-tables/:table',
    authMiddleware.authenticate.bind(authMiddleware),
    authMiddleware.requireRole('admin'),
    (req: AuthRequest, res: Response) => {
      const table = req.params.table;
      service.getQueryAuditor().removeSensitiveTable(table);

      res.json({
        success: true,
        message: `Table ${table} removed from sensitive tables`,
        config: service.getQueryAuditor().getConfig()
      });
    }
  );

  return router;
}
