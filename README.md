# 异构数据库联邦查询服务

一个支持 MySQL、PostgreSQL、MongoDB、Elasticsearch 四种数据源的联邦查询服务，提供统一的 SQL 查询入口。

## 功能特性

### 1. 多数据源接入
- **MySQL**: 关系型数据库，支持完整的 SQL 查询
- **PostgreSQL**: 高级关系型数据库，支持复杂查询和聚合
- **MongoDB**: 文档数据库，支持灵活的文档查询
- **Elasticsearch**: 搜索引擎，支持全文搜索和聚合分析

### 2. SQL 解析与适配
- 标准 SQL 语法解析，支持 SELECT 查询
- 自动将 SQL 转换为对应数据源的查询语法
- 支持跨库关联查询（JOIN）
- 支持 WHERE、GROUP BY、HAVING、ORDER BY、LIMIT 等子句
- 支持聚合函数 COUNT、SUM、AVG、MAX、MIN

### 3. 查询优化
- **自动路由**: 智能选择最优数据源执行查询
- **查询缓存**: LRU 缓存，TTL 过期策略
- **分页优化**: 自动处理大结果集分页
- **超时控制**: 可配置的查询超时时间
- **查询统计**: 记录查询历史和性能指标

### 4. 权限控制
- **JWT 认证**: 基于 Token 的身份认证
- **角色权限**: admin、user、viewer 三种角色
- **数据源级别权限**: 控制用户对数据源的访问
- **表级别权限**: 精确控制用户可访问的表
- **读/写权限**: 细粒度的操作权限控制

## 项目结构

```
m2/
├── src/
│   ├── datasources/           # 数据源连接器
│   │   ├── BaseDataSource.ts
│   │   ├── MySQLDataSource.ts
│   │   ├── PostgreSQLDataSource.ts
│   │   ├── MongoDBDataSource.ts
│   │   ├── ElasticsearchDataSource.ts
│   │   └── DataSourceFactory.ts
│   ├── sql/                   # SQL 解析与适配
│   │   ├── SQLParser.ts
│   │   ├── QueryAdapter.ts
│   │   └── CrossDatabaseJoinProcessor.ts
│   ├── optimizer/             # 查询优化模块
│   │   ├── QueryCache.ts
│   │   ├── QueryOptimizer.ts
│   │   └── QueryRouter.ts
│   ├── security/              # 安全与权限模块
│   │   ├── PermissionManager.ts
│   │   └── AuthMiddleware.ts
│   ├── routes/                # API 路由
│   │   ├── query.ts
│   │   ├── datasources.ts
│   │   └── permissions.ts
│   ├── types/                 # 类型定义
│   │   └── index.ts
│   ├── FederatedQueryService.ts   # 核心服务类
│   └── index.ts               # 服务入口
├── config/
│   └── datasources.example.json
├── examples/
│   └── usage-examples.md
├── package.json
├── tsconfig.json
└── README.md
```

## 核心模块说明

### 数据源连接器 ([src/datasources/](file:///c:/Users/wangshiji/Desktop/%E6%A0%87%E6%B3%A8wsj/m2/src/datasources/))

- [BaseDataSource.ts](file:///c:/Users/wangshiji/Desktop/%E6%A0%87%E6%B3%A8wsj/m2/src/datasources/BaseDataSource.ts): 抽象基类，定义数据源接口
- [MySQLDataSource.ts](file:///c:/Users/wangshiji/Desktop/%E6%A0%87%E6%B3%A8wsj/m2/src/datasources/MySQLDataSource.ts): MySQL 连接器
- [PostgreSQLDataSource.ts](file:///c:/Users/wangshiji/Desktop/%E6%A0%87%E6%B3%A8wsj/m2/src/datasources/PostgreSQLDataSource.ts): PostgreSQL 连接器
- [MongoDBDataSource.ts](file:///c:/Users/wangshiji/Desktop/%E6%A0%87%E6%B3%A8wsj/m2/src/datasources/MongoDBDataSource.ts): MongoDB 连接器，聚合管道实现
- [ElasticsearchDataSource.ts](file:///c:/Users/wangshiji/Desktop/%E6%A0%87%E6%B3%A8wsj/m2/src/datasources/ElasticsearchDataSource.ts): Elasticsearch 连接器，DSL 查询构建
- [DataSourceFactory.ts](file:///c:/Users/wangshiji/Desktop/%E6%A0%87%E6%B3%A8wsj/m2/src/datasources/DataSourceFactory.ts): 工厂类和数据源管理器

### SQL 解析与适配 ([src/sql/](file:///c:/Users/wangshiji/Desktop/%E6%A0%87%E6%B3%A8wsj/m2/src/sql/))

- [SQLParser.ts](file:///c:/Users/wangshiji/Desktop/%E6%A0%87%E6%B3%A8wsj/m2/src/sql/SQLParser.ts): SQL 解析器，支持 node-sql-parser 和自定义 fallback
- [QueryAdapter.ts](file:///c:/Users/wangshiji/Desktop/%E6%A0%87%E6%B3%A8wsj/m2/src/sql/QueryAdapter.ts): 查询适配器，生成查询执行计划
- [CrossDatabaseJoinProcessor.ts](file:///c:/Users/wangshiji/Desktop/%E6%A0%87%E6%B3%A8wsj/m2/src/sql/CrossDatabaseJoinProcessor.ts): 跨库 JOIN 处理器

### 查询优化 ([src/optimizer/](file:///c:/Users/wangshiji/Desktop/%E6%A0%87%E6%B3%A8wsj/m2/src/optimizer/))

- [QueryCache.ts](file:///c:/Users/wangshiji/Desktop/%E6%A0%87%E6%B3%A8wsj/m2/src/optimizer/QueryCache.ts): LRU 查询缓存
- [QueryOptimizer.ts](file:///c:/Users/wangshiji/Desktop/%E6%A0%87%E6%B3%A8wsj/m2/src/optimizer/QueryOptimizer.ts): 查询优化器，智能路由评分
- [QueryRouter.ts](file:///c:/Users/wangshiji/Desktop/%E6%A0%87%E6%B3%A8wsj/m2/src/optimizer/QueryRouter.ts): 查询执行路由

### 权限控制 ([src/security/](file:///c:/Users/wangshiji/Desktop/%E6%A0%87%E6%B3%A8wsj/m2/src/security/))

- [PermissionManager.ts](file:///c:/Users/wangshiji/Desktop/%E6%A0%87%E6%B3%A8wsj/m2/src/security/PermissionManager.ts): 权限管理
- [AuthMiddleware.ts](file:///c:/Users/wangshiji/Desktop/%E6%A0%87%E6%B3%A8wsj/m2/src/security/AuthMiddleware.ts): JWT 认证中间件

## 快速开始

### 安装依赖

```bash
npm install
```

### 编译

```bash
npm run build
```

### 启动服务

```bash
npm start
```

服务运行在 http://localhost:3000

### 默认账户

| 用户名 | 密码 | 角色 | 权限 |
|--------|------|------|------|
| admin | admin | admin | 完全访问 |
| user1 | user1 | user | 受限访问 |
| viewer1 | viewer1 | viewer | 只读 |

## API 接口

### 认证
- `POST /api/v1/permissions/token` - 获取访问令牌

### 查询
- `POST /api/v1/query/execute` - 执行联邦查询
- `GET /api/v1/query/parse` - 解析 SQL 语句
- `POST /api/v1/query/explain` - 获取查询执行计划
- `POST /api/v1/query/native` - 执行原生查询
- `GET /api/v1/query/running` - 查看运行中的查询
- `POST /api/v1/query/cancel/:id` - 取消查询
- `GET /api/v1/query/stats` - 查询统计信息
- `POST /api/v1/query/cache/clear` - 清空缓存

### 数据源管理
- `GET /api/v1/datasources` - 列出数据源
- `POST /api/v1/datasources` - 添加数据源
- `GET /api/v1/datasources/:id` - 获取数据源详情
- `DELETE /api/v1/datasources/:id` - 删除数据源
- `POST /api/v1/datasources/test` - 测试连接
- `GET /api/v1/datasources/:id/tables` - 获取可访问的表

### 权限管理
- `GET /api/v1/permissions/users` - 列出用户
- `POST /api/v1/permissions/users` - 创建用户
- `DELETE /api/v1/permissions/users/:id` - 删除用户
- `POST /api/v1/permissions/grant` - 授予权限
- `DELETE /api/v1/permissions/revoke/:userId/:dataSourceId` - 撤销权限

## 查询示例

### 单数据源查询

```sql
SELECT id, name, email FROM users WHERE status = 'active' LIMIT 10
```

### 跨库 JOIN 查询

```sql
SELECT u.id, u.name, u.email, p.address, p.phone
FROM users u
INNER JOIN user_profiles p ON u.id = p.user_id
WHERE u.status = 'active'
ORDER BY u.name ASC
```

### 聚合查询

```sql
SELECT category_id, 
       COUNT(*) as product_count, 
       AVG(price) as avg_price
FROM products
GROUP BY category_id
HAVING product_count > 10
```

## 架构设计

### 跨库查询流程

1. **SQL 解析**: 将输入的 SQL 解析为抽象语法树
2. **查询适配**: 分析查询中涉及的表，确定所属数据源
3. **计划生成**: 生成查询执行计划，包括跨库后处理步骤
4. **查询优化**: 智能路由、缓存检查、超时设置
5. **并行执行**: 同时向多个数据源发送查询请求
6. **结果合并**: 在内存中执行 JOIN、过滤、排序等后处理
7. **结果返回**: 返回统一格式的查询结果

### 缓存策略

- 使用 SHA-256 哈希 SQL + 参数生成缓存键
- LRU 缓存淘汰策略
- 可配置的 TTL 过期时间
- 按数据源和表名支持缓存失效

### 权限检查流程

1. 验证 JWT Token 获取用户身份
2. 解析查询涉及的所有表和数据源
3. 检查用户对每个数据源的访问权限
4. 检查用户对每个表的访问权限
5. 检查所需的操作权限（读/写）

## 配置说明

### 数据源配置

```json
{
  "id": "mysql-001",
  "name": "MySQL Primary",
  "type": "mysql",
  "host": "localhost",
  "port": 3306,
  "database": "ecommerce",
  "username": "root",
  "password": "password",
  "options": {
    "tables": ["users", "orders", "products"]
  }
}
```

### 查询优化配置

```typescript
{
  optimization: {
    cache: {
      enabled: true,
      ttl: 5 * 60 * 1000,
      maxSize: 1000
    },
    defaultTimeout: 30000,
    maxPageSize: 1000
  }
}
```

## 开发说明

### 添加新的数据源类型

1. 继承 `BaseDataSource` 抽象类
2. 实现 `connect()`、`disconnect()`、`query()`、`executeNativeQuery()`、`testConnection()` 方法
3. 在 `DataSourceFactory` 中添加类型支持

### 扩展 SQL 支持

- 修改 `SQLParser.ts` 中的 `fallbackParse()` 方法添加新的 SQL 语法支持
- 在 `QueryAdapter.ts` 中添加查询适配逻辑

## 注意事项

1. **跨库查询性能**: 跨库 JOIN 需要在内存中进行，大数据量时可能影响性能
2. **缓存一致性**: 数据更新时需要手动清除相关缓存
3. **SQL 限制**: 目前仅支持 SELECT 查询，不支持 INSERT/UPDATE/DELETE
4. **连接管理**: 确保在服务关闭时正确关闭所有数据库连接

## 相关文档

- [使用示例](examples/usage-examples.md)
- [示例数据源配置](config/datasources.example.json)

## License

MIT
