import { Request, Response, NextFunction } from 'express';
import * as jwt from 'jsonwebtoken';
import { PermissionManager } from './PermissionManager';

export interface AuthRequest extends Request {
  user?: {
    id: string;
    username: string;
    role: string;
  };
}

export class AuthMiddleware {
  private permissionManager: PermissionManager;
  private jwtSecret: string;

  constructor(permissionManager: PermissionManager, jwtSecret: string = 'federated-query-secret') {
    this.permissionManager = permissionManager;
    this.jwtSecret = jwtSecret;
  }

  authenticate(req: AuthRequest, res: Response, next: NextFunction): void {
    const authHeader = req.headers.authorization;
    
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({
        success: false,
        error: 'Authorization header is required'
      });
      return;
    }

    const token = authHeader.substring(7);

    try {
      const decoded = jwt.verify(token, this.jwtSecret) as any;
      req.user = {
        id: decoded.id,
        username: decoded.username,
        role: decoded.role
      };
      next();
    } catch (error) {
      res.status(401).json({
        success: false,
        error: 'Invalid or expired token'
      });
    }
  }

  generateToken(userId: string, username: string, role: string): string {
    return jwt.sign(
      { id: userId, username, role },
      this.jwtSecret,
      { expiresIn: '24h' }
    );
  }

  requireRole(...roles: string[]) {
    return (req: AuthRequest, res: Response, next: NextFunction): void => {
      if (!req.user) {
        res.status(401).json({
          success: false,
          error: 'Authentication required'
        });
        return;
      }

      if (!roles.includes(req.user.role)) {
        res.status(403).json({
          success: false,
          error: 'Insufficient role permissions'
        });
        return;
      }

      next();
    };
  }

  requireDataSourcePermission(dataSourceIdParam: string, permission: 'read' | 'write' = 'read') {
    return (req: AuthRequest, res: Response, next: NextFunction): void => {
      if (!req.user) {
        res.status(401).json({
          success: false,
          error: 'Authentication required'
        });
        return;
      }

      const dataSourceId = req.params[dataSourceIdParam] || req.body[dataSourceIdParam];
      
      if (!dataSourceId) {
        res.status(400).json({
          success: false,
          error: 'Data source ID is required'
        });
        return;
      }

      const check = this.permissionManager.checkDataSourcePermission(
        req.user.id,
        dataSourceId,
        permission
      );

      if (!check.allowed) {
        res.status(403).json({
          success: false,
          error: check.reason || 'Permission denied',
          missingPermissions: check.missingPermissions
        });
        return;
      }

      next();
    };
  }

  requireTablePermission(dataSourceIdParam: string, tableNameParam: string, permission: 'read' | 'write' = 'read') {
    return (req: AuthRequest, res: Response, next: NextFunction): void => {
      if (!req.user) {
        res.status(401).json({
          success: false,
          error: 'Authentication required'
        });
        return;
      }

      const dataSourceId = req.params[dataSourceIdParam] || req.body[dataSourceIdParam];
      const tableName = req.params[tableNameParam] || req.body[tableNameParam];

      if (!dataSourceId || !tableName) {
        res.status(400).json({
          success: false,
          error: 'Data source ID and table name are required'
        });
        return;
      }

      const check = this.permissionManager.checkTablePermission(
        req.user.id,
        dataSourceId,
        tableName,
        permission
      );

      if (!check.allowed) {
        res.status(403).json({
          success: false,
          error: check.reason || 'Permission denied',
          missingPermissions: check.missingPermissions
        });
        return;
      }

      next();
    };
  }
}
