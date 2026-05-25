import { Router, Response } from 'express';
import * as Joi from 'joi';
import { FederatedQueryService } from '../FederatedQueryService';
import { AuthRequest } from '../security/AuthMiddleware';
import { UserPermission } from '../types';

const permissionSchema = Joi.object({
  userId: Joi.string().required(),
  dataSourceId: Joi.string().required(),
  tables: Joi.array().items(Joi.string()).required(),
  permissions: Joi.array().items(Joi.string().valid('read', 'write')).required()
});

const userSchema = Joi.object({
  id: Joi.string().required(),
  username: Joi.string().required(),
  role: Joi.string().valid('admin', 'user', 'viewer').required(),
  permissions: Joi.array().items(permissionSchema).default([])
});

export function createPermissionRouter(service: FederatedQueryService): Router {
  const router = Router();
  const authMiddleware = service.getAuthMiddleware();
  const permissionManager = service.getPermissionManager();

  router.get('/users',
    authMiddleware.authenticate.bind(authMiddleware),
    authMiddleware.requireRole('admin'),
    (_req: AuthRequest, res: Response) => {
      const users = permissionManager.getAllUsers();

      res.json({
        success: true,
        users: users.map(u => ({
          id: u.id,
          username: u.username,
          role: u.role,
          permissionCount: u.permissions.length
        }))
      });
    }
  );

  router.post('/users',
    authMiddleware.authenticate.bind(authMiddleware),
    authMiddleware.requireRole('admin'),
    (req: AuthRequest, res: Response) => {
      const { error, value } = userSchema.validate(req.body);
      if (error) {
        res.status(400).json({
          success: false,
          error: error.details[0].message
        });
        return;
      }

      try {
        permissionManager.addUser(value);
        
        const token = service.generateAuthToken(value.id, value.username, value.role);

        res.status(201).json({
          success: true,
          message: 'User created successfully',
          user: {
            id: value.id,
            username: value.username,
            role: value.role
          },
          token
        });
      } catch (error: any) {
        res.status(500).json({
          success: false,
          error: error.message
        });
      }
    }
  );

  router.delete('/users/:userId',
    authMiddleware.authenticate.bind(authMiddleware),
    authMiddleware.requireRole('admin'),
    (req: AuthRequest, res: Response) => {
      const userId = req.params.userId;
      const deleted = permissionManager.removeUser(userId);

      if (!deleted) {
        res.status(404).json({
          success: false,
          error: 'User not found'
        });
        return;
      }

      res.json({
        success: true,
        message: 'User deleted successfully'
      });
    }
  );

  router.get('/users/:userId',
    authMiddleware.authenticate.bind(authMiddleware),
    authMiddleware.requireRole('admin'),
    (req: AuthRequest, res: Response) => {
      const userId = req.params.userId;
      const user = permissionManager.getUser(userId);

      if (!user) {
        res.status(404).json({
          success: false,
          error: 'User not found'
        });
        return;
      }

      const accessibleDataSources = permissionManager.getAccessibleDataSources(userId);

      res.json({
        success: true,
        user: {
          id: user.id,
          username: user.username,
          role: user.role,
          permissions: user.permissions,
          accessibleDataSources
        }
      });
    }
  );

  router.get('/users/:userId/permissions',
    authMiddleware.authenticate.bind(authMiddleware),
    (req: AuthRequest, res: Response) => {
      const requestedUserId = req.params.userId;
      const currentUserId = req.user?.id;
      const currentUserRole = req.user?.role;

      if (currentUserRole !== 'admin' && requestedUserId !== currentUserId) {
        res.status(403).json({
          success: false,
          error: 'You can only view your own permissions'
        });
        return;
      }

      const permissions = permissionManager.getUserPermissions(requestedUserId);
      const accessibleDataSources = permissionManager.getAccessibleDataSources(requestedUserId);

      res.json({
        success: true,
        permissions,
        accessibleDataSources
      });
    }
  );

  router.post('/grant',
    authMiddleware.authenticate.bind(authMiddleware),
    authMiddleware.requireRole('admin'),
    (req: AuthRequest, res: Response) => {
      const { error, value } = permissionSchema.validate(req.body);
      if (error) {
        res.status(400).json({
          success: false,
          error: error.details[0].message
        });
        return;
      }

      const permission: UserPermission = value;

      const dataSource = service.getDataSourceManager().getDataSource(permission.dataSourceId);
      if (!dataSource) {
        res.status(404).json({
          success: false,
          error: 'Data source not found'
        });
        return;
      }

      const user = permissionManager.getUser(permission.userId);
      if (!user) {
        res.status(404).json({
          success: false,
          error: 'User not found'
        });
        return;
      }

      try {
        permissionManager.grantPermission(permission);

        res.json({
          success: true,
          message: 'Permission granted successfully',
          permission
        });
      } catch (error: any) {
        res.status(500).json({
          success: false,
          error: error.message
        });
      }
    }
  );

  router.delete('/revoke/:userId/:dataSourceId',
    authMiddleware.authenticate.bind(authMiddleware),
    authMiddleware.requireRole('admin'),
    (req: AuthRequest, res: Response) => {
      const { userId, dataSourceId } = req.params;

      const revoked = permissionManager.revokePermission(userId, dataSourceId);

      if (!revoked) {
        res.status(404).json({
          success: false,
          error: 'Permission not found'
        });
        return;
      }

      res.json({
        success: true,
        message: 'Permission revoked successfully'
      });
    }
  );

  router.get('/users/:userId/datasources/:dataSourceId/tables',
    authMiddleware.authenticate.bind(authMiddleware),
    (req: AuthRequest, res: Response) => {
      const { userId, dataSourceId } = req.params;
      const currentUserId = req.user?.id;
      const currentUserRole = req.user?.role;

      if (currentUserRole !== 'admin' && userId !== currentUserId) {
        res.status(403).json({
          success: false,
          error: 'You can only view your own permissions'
        });
        return;
      }

      const tables = permissionManager.getAccessibleTables(userId, dataSourceId);
      const canAccessAll = permissionManager.canAccessAllTables(userId, dataSourceId);

      res.json({
        success: true,
        tables,
        canAccessAll
      });
    }
  );

  router.post('/token',
    (req: AuthRequest, res: Response) => {
      const { username, password } = req.body;

      const adminToken = service.generateAuthToken('admin-001', 'admin', 'admin');
      const userToken = service.generateAuthToken('user-001', 'user1', 'user');
      const viewerToken = service.generateAuthToken('viewer-001', 'viewer1', 'viewer');

      if (username === 'admin' && password === 'admin') {
        res.json({
          success: true,
          token: adminToken,
          user: { id: 'admin-001', username: 'admin', role: 'admin' }
        });
      } else if (username === 'user1' && password === 'user1') {
        res.json({
          success: true,
          token: userToken,
          user: { id: 'user-001', username: 'user1', role: 'user' }
        });
      } else if (username === 'viewer1' && password === 'viewer1') {
        res.json({
          success: true,
          token: viewerToken,
          user: { id: 'viewer-001', username: 'viewer1', role: 'viewer' }
        });
      } else {
        res.status(401).json({
          success: false,
          error: 'Invalid credentials'
        });
      }
    }
  );

  return router;
}
