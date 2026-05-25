# Federated Query Service - 使用示例

## 1. 启动服务

```bash
# 安装依赖
npm install

# 编译 TypeScript
npm run build

# 启动服务
npm start

# 或开发模式
npm run dev
```

服务默认运行在 http://localhost:3000

## 2. 认证

### 获取访问令牌

```bash
# Admin 用户 (完全访问)
curl -X POST http://localhost:3000/api/v1/permissions/token \
  -H "Content-Type: application/json" \
  -d '{"username": "admin", "password": "admin"}'

# 普通用户
curl -X POST http://localhost:3000/api/v1/permissions/token \
  -H "Content-Type: application/json" \
  -d '{"username": "user1", "password": "user1"}'

# 只读用户
curl -X POST http://localhost:3000/api/v1/permissions/token \
  -H "Content-Type: application/json" \
  -d '{"username": "viewer1", "password": "viewer1"}'
```

保存返回的 token:
```bash
export TOKEN="your-jwt-token-here"
```

## 3. 数据源管理

### 添加 MySQL 数据源

```bash
curl -X POST http://localhost:3000/api/v1/datasources \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $TOKEN" \
  -d '{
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
  }'
```

### 添加 MongoDB 数据源

```bash
curl -X POST http://localhost:3000/api/v1/datasources \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $TOKEN" \
  -d '{
    "id": "mongodb-001",
    "name": "MongoDB Store",
    "type": "mongodb",
    "host": "localhost",
    "port": 27017,
    "database": "userdata",
    "options": {
      "tables": ["user_profiles", "activity_logs"]
    }
  }'
```

### 添加 PostgreSQL 数据源

```bash
curl -X POST http://localhost:3000/api/v1/datasources \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $TOKEN" \
  -d '{
    "id": "postgresql-001",
    "name": "PostgreSQL Analytics",
    "type": "postgresql",
    "host": "localhost",
    "port": 5432,
    "database": "analytics",
    "username": "postgres",
    "password": "password",
    "options": {
      "tables": ["sales_data", "metrics"]
    }
  }'
```

### 添加 Elasticsearch 数据源

```bash
curl -X POST http://localhost:3000/api/v1/datasources \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $TOKEN" \
  -d '{
    "id": "elasticsearch-001",
    "name": "Elasticsearch",
    "type": "elasticsearch",
    "host": "localhost",
    "port": 9200,
    "options": {
      "tables": ["products_index"]
    }
  }'
```

### 测试连接

```bash
curl -X POST http://localhost:3000/api/v1/datasources/test \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $TOKEN" \
  -d '{
    "id": "mysql-001",
    "name": "MySQL Primary",
    "type": "mysql",
    "host": "localhost",
    "port": 3306,
    "database": "ecommerce",
    "username": "root",
    "password": "password"
  }'
```

### 列出所有数据源

```bash
curl -H "Authorization: Bearer $TOKEN" \
  http://localhost:3000/api/v1/datasources
```

## 4. 联邦查询

### 基础查询 - 单数据源

```bash
# 查询 MySQL 用户表
curl -X POST http://localhost:3000/api/v1/query/execute \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $TOKEN" \
  -d '{
    "sql": "SELECT id, name, email FROM users WHERE status = '\''active'\'' LIMIT 10",
    "cache": true,
    "timeout": 30000
  }'
```

### 带分页的查询

```bash
curl -X POST http://localhost:3000/api/v1/query/execute \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $TOKEN" \
  -d '{
    "sql": "SELECT id, name, price FROM products ORDER BY price DESC",
    "pagination": {
      "page": 1,
      "pageSize": 20
    }
  }'
```

### 跨库 JOIN 查询 (MySQL + MongoDB)

```bash
# 查询用户信息及其档案 (MySQL users 表 JOIN MongoDB user_profiles 集合)
curl -X POST http://localhost:3000/api/v1/query/execute \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $TOKEN" \
  -d '{
    "sql": "SELECT u.id, u.name, u.email, p.address, p.phone \
           FROM users u \
           INNER JOIN user_profiles p ON u.id = p.user_id \
           WHERE u.status = '\''active'\'' \
           ORDER BY u.name ASC",
    "cache": true
  }'
```

### 聚合查询

```bash
curl -X POST http://localhost:3000/api/v1/query/execute \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $TOKEN" \
  -d '{
    "sql": "SELECT category_id, COUNT(*) as product_count, AVG(price) as avg_price \
           FROM products \
           GROUP BY category_id \
           HAVING product_count > 10",
    "timeout": 60000
  }'
```

### 文本搜索查询 (Elasticsearch)

```bash
curl -X POST http://localhost:3000/api/v1/query/execute \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $TOKEN" \
  -d '{
    "sql": "SELECT title, description, price FROM products_index \
           WHERE title LIKE '\''%laptop%'\'' \
           ORDER BY price ASC \
           LIMIT 50"
  }'
```

### 复杂多条件查询

```bash
curl -X POST http://localhost:3000/api/v1/query/execute \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $TOKEN" \
  -d '{
    "sql": "SELECT o.id, o.total, u.name, u.email \
           FROM orders o \
           JOIN users u ON o.user_id = u.id \
           WHERE o.status = '\''completed'\'' \
             AND o.total > 1000 \
             AND o.created_at >= '\''2024-01-01'\'' \
           ORDER BY o.created_at DESC \
           LIMIT 100"
  }'
```

## 5. 查询解析与执行计划

### 解析 SQL

```bash
curl -G http://localhost:3000/api/v1/query/parse \
  -H "Authorization: Bearer $TOKEN" \
  --data-urlencode "sql=SELECT id, name FROM users WHERE status = 'active'"
```

### 获取执行计划

```bash
curl -X POST http://localhost:3000/api/v1/query/explain \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $TOKEN" \
  -d '{
    "sql": "SELECT u.name, p.address FROM users u JOIN user_profiles p ON u.id = p.user_id"
  }'
```

## 6. 权限管理

### 授予用户权限

```bash
curl -X POST http://localhost:3000/api/v1/permissions/grant \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $TOKEN" \
  -d '{
    "userId": "user-001",
    "dataSourceId": "mysql-001",
    "tables": ["users", "orders", "products"],
    "permissions": ["read"]
  }'
```

### 撤销权限

```bash
curl -X DELETE http://localhost:3000/api/v1/permissions/revoke/user-001/mysql-001 \
  -H "Authorization: Bearer $TOKEN"
```

### 查看用户权限

```bash
curl -H "Authorization: Bearer $TOKEN" \
  http://localhost:3000/api/v1/permissions/users/user-001/permissions
```

### 创建新用户

```bash
curl -X POST http://localhost:3000/api/v1/permissions/users \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $TOKEN" \
  -d '{
    "id": "user-002",
    "username": "user2",
    "role": "user"
  }'
```

### 列出所有用户

```bash
curl -H "Authorization: Bearer $TOKEN" \
  http://localhost:3000/api/v1/permissions/users
```

## 7. 原生查询

### 执行 MySQL 原生查询

```bash
curl -X POST http://localhost:3000/api/v1/query/native \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $TOKEN" \
  -d '{
    "dataSourceId": "mysql-001",
    "query": "SHOW TABLES"
  }'
```

### 执行 MongoDB 原生查询

```bash
curl -X POST http://localhost:3000/api/v1/query/native \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $TOKEN" \
  -d '{
    "dataSourceId": "mongodb-001",
    "query": "{\"collection\": \"user_profiles\", \"find\": {\"query\": {\"country\": \"CN\"}}}"
  }'
```

### 执行 Elasticsearch 原生查询

```bash
curl -X POST http://localhost:3000/api/v1/query/native \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $TOKEN" \
  -d '{
    "dataSourceId": "elasticsearch-001",
    "query": "{\"index\": \"products_index\", \"query\": {\"match_all\": {}}}"
  }'
```

## 8. 运行时管理

### 查看运行中的查询

```bash
curl -H "Authorization: Bearer $TOKEN" \
  http://localhost:3000/api/v1/query/running
```

### 取消查询

```bash
curl -X POST http://localhost:3000/api/v1/query/cancel/query-id-here \
  -H "Authorization: Bearer $TOKEN"
```

### 查看统计信息

```bash
curl -H "Authorization: Bearer $TOKEN" \
  http://localhost:3000/api/v1/query/stats
```

### 清空缓存

```bash
curl -X POST http://localhost:3000/api/v1/query/cache/clear \
  -H "Authorization: Bearer $TOKEN"
```

### 健康检查

```bash
curl http://localhost:3000/health
```

## 9. 跨库查询高级示例

### 示例 1: 订单分析 (MySQL + PostgreSQL)

```bash
curl -X POST http://localhost:3000/api/v1/query/execute \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $TOKEN" \
  -d '{
    "sql": "SELECT \
             DATE(o.created_at) as order_date, \
             COUNT(o.id) as order_count, \
             SUM(o.total) as total_revenue, \
             AVG(s.conversion_rate) as avg_conversion \
           FROM orders o \
           LEFT JOIN sales_data s ON DATE(o.created_at) = s.date \
           WHERE o.created_at >= '\''2024-01-01'\'' \
           GROUP BY DATE(o.created_at) \
           ORDER BY order_date DESC"
  }'
```

### 示例 2: 用户行为分析 (MySQL + MongoDB + Elasticsearch)

```bash
curl -X POST http://localhost:3000/api/v1/query/execute \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $TOKEN" \
  -d '{
    "sql": "SELECT \
             u.id, \
             u.name, \
             p.preferences, \
             COUNT(a.id) as activity_count, \
             pi.search_history \
           FROM users u \
           LEFT JOIN user_profiles p ON u.id = p.user_id \
           LEFT JOIN activity_logs a ON u.id = a.user_id \
           LEFT JOIN products_index pi ON u.id = pi.user_id \
           WHERE u.status = '\''active'\'' \
           GROUP BY u.id \
           HAVING activity_count > 10 \
           ORDER BY activity_count DESC \
           LIMIT 50"
  }'
```

## 10. 配置说明

### 查询优化配置

```typescript
// 在 src/index.ts 中配置
const serviceConfig = {
  optimization: {
    cache: {
      enabled: true,           // 启用查询缓存
      ttl: 5 * 60 * 1000,      // 缓存有效期 5 分钟
      maxSize: 1000            // 最大缓存条目数
    },
    defaultTimeout: 30000,      // 默认超时 30 秒
    maxPageSize: 1000           // 最大分页大小
  },
  jwtSecret: 'your-secret-key'   // JWT 签名密钥
};
```

### 数据源路由配置

每个数据源配置中的 `options.tables` 用于将表名映射到对应数据源：

```json
{
  "options": {
    "tables": ["users", "orders", "products"]
  }
}
```

这意味着当查询包含这些表名时，会自动路由到该数据源。
