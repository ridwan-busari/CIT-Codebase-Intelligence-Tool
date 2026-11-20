# CIT Deployment Guide

## Overview

This guide covers deploying CIT (Codebase Intelligence Tool) from development to production, with options for Docker Compose, Kubernetes, and Cloud Run.

---

## Architecture

```
┌─────────────────────────────────────────────────────────────────────────┐
│                         Production Architecture                         │
├─────────────────────────────────────────────────────────────────────────┤
│                                                                         │
│  ┌──────────┐     ┌──────────┐     ┌──────────┐     ┌──────────┐     │
│  │   CDN    │────▶│  Load    │────▶│  Frontend│     │  Backend │     │
│  │ (CloudFl)│     │ Balancer │     │  (Next.js)     │ (NestJS) │     │
│  └──────────┘     └──────────┘     └──────────┘     └──────────┘     │
│                                               │            │          │
│                                    ┌──────────┴────┐        │          │
│                                    │               │        │          │
│                            ┌───────▼───┐    ┌──────▼───┐   │          │
│                            │  Redis    │    │PostgreSQL│   │          │
│                            │ (BullMQ)  │    │  (Data)  │   │          │
│                            └───────────┘    └──────────┘   │          │
│                                                           ▼          │
│                                                    ┌──────────┐     │
│                                                    │ChromaDB/ │     │
│                                                    │Qdrant/   │     │
│                                                    │Pinecone  │     │
│                                                    └──────────┘     │
│                                                           ▼          │
│                                                    ┌──────────┐     │
│                                                    │ Object   │     │
│                                                    │ Storage  │     │
│                                                    │ (S3/GCS) │     │
│                                                    └──────────┘     │
└─────────────────────────────────────────────────────────────────────┘
```

---

## Prerequisites

- Docker 24+ / Docker Compose 2+
- Kubernetes 1.28+ (for K8s deployment)
- Google Cloud / AWS / Azure account (for managed services)
- Domain name with DNS control
- SSL certificates (Let's Encrypt or managed)

---

## Environment Variables

### Required for All Deployments

```bash
# Database
DB_HOST=postgres
DB_PORT=5432
DB_USER=cit
DB_PASSWORD=secure-password
DB_NAME=cit
DB_SSL=false
DB_POOL_MAX=20

# Redis (BullMQ)
REDIS_HOST=redis
REDIS_PORT=6379

# Vector Store
CHROMA_HOST=chromadb
CHROMA_PORT=8000

# Embeddings (choose one)
OPENAI_API_KEY=sk-...
OPENAI_EMBEDDING_MODEL=text-embedding-3-small

# Or Ollama (local)
ENABLE_OLLAMA=false
OLLAMA_BASE_URL=http://ollama:11434
OLLAMA_EMBEDDING_MODEL=mxbai-embed-large

# LLM
OPENAI_CHAT_MODEL=gpt-4o-mini

# Re-ranking
COHERE_API_KEY=...
COHERE_RERANK_MODEL=rerank-english-v3.0

# Auth
JWT_SECRET=your-32-char-min-secret
JWT_EXPIRES_IN=7d

# Encryption (for tokens, webhook secrets)
ENCRYPTION_KEY=your-32-char-encryption-key

# App
NODE_ENV=production
PORT=4001
FRONTEND_URL=https://your-domain.com

# OAuth (optional)
GITHUB_CLIENT_ID=
GITHUB_CLIENT_SECRET=
GITLAB_CLIENT_ID=
GITLAB_CLIENT_SECRET=
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
```

---

## Option 1: Docker Compose (Development / Small Production)

### docker-compose.yml

```yaml
version: '3.8'

services:
  postgres:
    image: pgvector/pgvector:pg16
    environment:
      POSTGRES_USER: cit
      POSTGRES_PASSWORD: ${DB_PASSWORD}
      POSTGRES_DB: cit
    volumes:
      - postgres_data:/var/lib/postgresql/data
    ports:
      - "5432:5432"
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U cit -d cit"]
      interval: 10s
      timeout: 5s
      retries: 5

  redis:
    image: redis:7-alpine
    command: redis-server --appendonly yes --maxmemory 512mb --maxmemory-policy allkeys-lru
    volumes:
      - redis_data:/data
    ports:
      - "6379:6379"
    healthcheck:
      test: ["CMD", "redis-cli", "ping"]
      interval: 10s
      timeout: 5s
      retries: 5

  chromadb:
    image: chromadb/chroma:0.4.22
    environment:
      CHROMA_SERVER_HOST: 0.0.0.0
      CHROMA_SERVER_PORT: 8000
      ALLOW_RESET: "true"
    volumes:
      - chroma_data:/chroma/chroma
    ports:
      - "8000:8000"
    healthcheck:
      test: ["CMD", "curl", "-f", "http://localhost:8000/api/v1/heartbeat"]
      interval: 30s
      timeout: 10s
      retries: 3

  backend:
    build:
      context: ./backend
      dockerfile: Dockerfile
    environment:
      - DB_HOST=postgres
      - REDIS_HOST=redis
      - CHROMA_HOST=chromadb
      - NODE_ENV=production
    ports:
      - "4001:4001"
    depends_on:
      postgres:
        condition: service_healthy
      redis:
        condition: service_healthy
      chromadb:
        condition: service_healthy
    deploy:
      resources:
        limits:
          memory: 2G
        reservations:
          memory: 1G

  frontend:
    build:
      context: ./frontend
      dockerfile: Dockerfile
    environment:
      - NEXT_PUBLIC_API_URL=http://backend:4001
    ports:
      - "3000:3000"
    depends_on:
      - backend

  # Optional: Ollama for local embeddings
  ollama:
    image: ollama/ollama:latest
    volumes:
      - ollama_data:/root/.ollama
    ports:
      - "11434:11434"
    deploy:
      resources:
        limits:
          memory: 8G
        reservations:
          memory: 4G
    profiles:
      - ollama

volumes:
  postgres_data:
  redis_data:
  chroma_data:
  ollama_data:
```

### Backend Dockerfile

```dockerfile
# backend/Dockerfile
FROM node:20-alpine AS base

# Install dependencies for native modules
RUN apk add --no-cache python3 make g++ sqlite-libs

WORKDIR /app

# Install dependencies
COPY package*.json ./
RUN npm ci --legacy-peer-deps

# Generate Prisma/Drizzle client
COPY drizzle.config.ts ./
COPY src/shared/db/schema.ts ./src/shared/db/
RUN npx drizzle-kit generate --config drizzle.config.ts

# Copy source
COPY . .

# Build
RUN npm run build

# Production stage
FROM node:20-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production

COPY --from=base /app/node_modules ./node_modules
COPY --from=base /app/dist ./dist
COPY --from=base /app/package*.json ./
COPY --from=base /app/drizzle ./drizzle

# Run migrations on startup
CMD ["sh", "-c", "npx drizzle-kit migrate --config drizzle.config.ts && node dist/main.js"]

EXPOSE 4001
```

### Frontend Dockerfile

```dockerfile
# frontend/Dockerfile
FROM node:20-alpine AS base
WORKDIR /app

COPY package*.json ./
RUN npm ci --legacy-peer-deps

COPY . .

# Build-time env
ARG NEXT_PUBLIC_API_URL
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL

RUN npm run build

# Production stage
FROM node:20-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production

COPY --from=base /app/node_modules ./node_modules
COPY --from=base /app/.next ./.next
COPY --from=base /app/public ./public
COPY --from=base /app/package*.json ./

EXPOSE 3000
CMD ["npm", "start"]
```

### Run with Docker Compose

```bash
# Development
docker-compose up -d

# Production (with Ollama)
docker-compose --profile ollama up -d

# View logs
docker-compose logs -f backend

# Run migrations manually
docker-compose exec backend npx drizzle-kit migrate --config drizzle.config.ts
```

---

## Option 2: Kubernetes (Production)

### Namespace & Config

```yaml
# k8s/namespace.yaml
apiVersion: v1
kind: Namespace
metadata:
  name: cit
  labels:
    name: cit
```

```yaml
# k8s/configmap.yaml
apiVersion: v1
kind: ConfigMap
metadata:
  name: cit-config
  namespace: cit
data:
  NODE_ENV: "production"
  PORT: "4001"
  DB_HOST: "cit-postgres"
  DB_PORT: "5432"
  DB_NAME: "cit"
  REDIS_HOST: "cit-redis"
  REDIS_PORT: "6379"
  CHROMA_HOST: "cit-chromadb"
  CHROMA_PORT: "8000"
  FRONTEND_URL: "https://cit.yourdomain.com"
  JWT_EXPIRES_IN: "7d"
```

```yaml
# k8s/secrets.yaml
apiVersion: v1
kind: Secret
metadata:
  name: cit-secrets
  namespace: cit
type: Opaque
stringData:
  DB_PASSWORD: "your-secure-password"
  JWT_SECRET: "your-32-char-min-secret"
  ENCRYPTION_KEY: "your-32-char-encryption-key"
  OPENAI_API_KEY: "sk-..."
  COHERE_API_KEY: "..."
```

### PostgreSQL (Cloud SQL / Managed)

```yaml
# k8s/postgres.yaml (if self-hosted)
apiVersion: apps/v1
kind: StatefulSet
metadata:
  name: cit-postgres
  namespace: cit
spec:
  serviceName: cit-postgres
  replicas: 1
  selector:
    matchLabels:
      app: cit-postgres
  template:
    metadata:
      labels:
        app: cit-postgres
    spec:
      containers:
      - name: postgres
        image: pgvector/pgvector:pg16
        env:
        - name: POSTGRES_USER
          value: "cit"
        - name: POSTGRES_PASSWORD
          valueFrom:
            secretKeyRef:
              name: cit-secrets
              key: DB_PASSWORD
        - name: POSTGRES_DB
          value: "cit"
        ports:
        - containerPort: 5432
        volumeMounts:
        - name: postgres-data
          mountPath: /var/lib/postgresql/data
        resources:
          requests:
            memory: "1Gi"
            cpu: "500m"
          limits:
            memory: "4Gi"
            cpu: "2000m"
  volumeClaimTemplates:
  - metadata:
      name: postgres-data
    spec:
      accessModes: ["ReadWriteOnce"]
      storageClassName: "ssd"
      resources:
        requests:
          storage: 100Gi
---
apiVersion: v1
kind: Service
metadata:
  name: cit-postgres
  namespace: cit
spec:
  ports:
  - port: 5432
    targetPort: 5432
  selector:
    app: cit-postgres
```

### Redis

```yaml
# k8s/redis.yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: cit-redis
  namespace: cit
spec:
  replicas: 1
  selector:
    matchLabels:
      app: cit-redis
  template:
    metadata:
      labels:
        app: cit-redis
    spec:
      containers:
      - name: redis
        image: redis:7-alpine
        command: ["redis-server", "--appendonly", "yes", "--maxmemory", "1gb", "--maxmemory-policy", "allkeys-lru"]
        ports:
        - containerPort: 6379
        volumeMounts:
        - name: redis-data
          mountPath: /data
        resources:
          requests:
            memory: "512Mi"
            cpu: "250m"
          limits:
            memory: "2Gi"
            cpu: "1000m"
      volumes:
      - name: redis-data
        emptyDir: {}
---
apiVersion: v1
kind: Service
metadata:
  name: cit-redis
  namespace: cit
spec:
  ports:
  - port: 6379
  selector:
    app: cit-redis
```

### ChromaDB

```yaml
# k8s/chromadb.yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: cit-chromadb
  namespace: cit
spec:
  replicas: 1
  selector:
    matchLabels:
      app: cit-chromadb
  template:
    metadata:
      labels:
        app: cit-chromadb
    spec:
      containers:
      - name: chromadb
        image: chromadb/chroma:0.4.22
        env:
        - name: CHROMA_SERVER_HOST
          value: "0.0.0.0"
        - name: CHROMA_SERVER_PORT
          value: "8000"
        - name: ALLOW_RESET
          value: "true"
        ports:
        - containerPort: 8000
        volumeMounts:
        - name: chroma-data
          mountPath: /chroma/chroma
        resources:
          requests:
            memory: "1Gi"
            cpu: "500m"
          limits:
            memory: "4Gi"
            cpu: "2000m"
      volumes:
      - name: chroma-data
        emptyDir: {}  # Use PVC in production
---
apiVersion: v1
kind: Service
metadata:
  name: cit-chromadb
  namespace: cit
spec:
  ports:
  - port: 8000
    targetPort: 8000
  selector:
    app: cit-chromadb
```

### Backend Deployment

```yaml
# k8s/backend.yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: cit-backend
  namespace: cit
spec:
  replicas: 3
  selector:
    matchLabels:
      app: cit-backend
  template:
    metadata:
      labels:
        app: cit-backend
    spec:
      containers:
      - name: backend
        image: your-registry/cit-backend:latest
        envFrom:
        - configMapRef:
            name: cit-config
        - secretRef:
            name: cit-secrets
        ports:
        - containerPort: 4001
        livenessProbe:
          httpGet:
            path: /health
            port: 4001
          initialDelaySeconds: 30
          periodSeconds: 10
        readinessProbe:
          httpGet:
            path: /health
            port: 4001
          initialDelaySeconds: 10
          periodSeconds: 5
        resources:
          requests:
            memory: "1Gi"
            cpu: "500m"
          limits:
            memory: "2Gi"
            cpu: "2000m"
---
apiVersion: v1
kind: Service
metadata:
  name: cit-backend
  namespace: cit
spec:
  ports:
  - port: 4001
    targetPort: 4001
  selector:
    app: cit-backend
```

### Frontend Deployment

```yaml
# k8s/frontend.yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: cit-frontend
  namespace: cit
spec:
  replicas: 3
  selector:
    matchLabels:
      app: cit-frontend
  template:
    metadata:
      labels:
        app: cit-frontend
    spec:
      containers:
      - name: frontend
        image: your-registry/cit-frontend:latest
        env:
        - name: NEXT_PUBLIC_API_URL
          value: "https://api.cit.yourdomain.com"
        ports:
        - containerPort: 3000
        livenessProbe:
          httpGet:
            path: /
            port: 3000
          initialDelaySeconds: 10
          periodSeconds: 10
        readinessProbe:
          httpGet:
            path: /
            port: 3000
          initialDelaySeconds: 5
          periodSeconds: 5
        resources:
          requests:
            memory: "256Mi"
            cpu: "100m"
          limits:
            memory: "512Mi"
            cpu: "500m"
---
apiVersion: v1
kind: Service
metadata:
  name: cit-frontend
  namespace: cit
spec:
  ports:
  - port: 3000
    targetPort: 3000
  selector:
    app: cit-frontend
```

### Ingress

```yaml
# k8s/ingress.yaml
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: cit-ingress
  namespace: cit
  annotations:
    cert-manager.io/cluster-issuer: "letsencrypt-prod"
    nginx.ingress.kubernetes.io/proxy-body-size: "50m"
    nginx.ingress.kubernetes.io/proxy-read-timeout: "300"
    nginx.ingress.kubernetes.io/proxy-send-timeout: "300"
spec:
  ingressClassName: nginx
  tls:
  - hosts:
    - cit.yourdomain.com
    - api.cit.yourdomain.com
    secretName: cit-tls
  rules:
  - host: cit.yourdomain.com
    http:
      paths:
      - path: /
        pathType: Prefix
        backend:
          service:
            name: cit-frontend
            port:
              number: 3000
  - host: api.cit.yourdomain.com
    http:
      paths:
      - path: /
        pathType: Prefix
        backend:
          service:
            name: cit-backend
            port:
              number: 4001
```

### HPA (Horizontal Pod Autoscaler)

```yaml
# k8s/hpa.yaml
apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
  name: cit-backend-hpa
  namespace: cit
spec:
  scaleTargetRef:
    apiVersion: apps/v1
    kind: Deployment
    name: cit-backend
  minReplicas: 3
  maxReplicas: 20
  metrics:
  - type: Resource
    resource:
      name: cpu
      target:
        type: Utilization
        averageUtilization: 70
  - type: Resource
    resource:
      name: memory
      target:
        type: Utilization
        averageUtilization: 80
  behavior:
    scaleDown:
      stabilizationWindowSeconds: 300
      policies:
      - type: Percent
        value: 10
        periodSeconds: 60
    scaleUp:
      stabilizationWindowSeconds: 0
      policies:
      - type: Percent
        value: 100
        periodSeconds: 15
      - type: Pods
        value: 4
        periodSeconds: 15
      selectPolicy: Max
```

---

## Option 3: Google Cloud Run (Serverless)

### Cloud Run Services

```yaml
# cloudrun/backend.yaml
apiVersion: serving.knative.dev/v1
kind: Service
metadata:
  name: cit-backend
  annotations:
    run.googleapis.com/ingress: all
    run.googleapis.com/execution-environment: gen2
spec:
  template:
    metadata:
      annotations:
        run.googleapis.com/cpu-throttling: "true"
        run.googleapis.com/startup-cpu-boost: "true"
        autoscaling.knative.dev/minScale: "1"
        autoscaling.knative.dev/maxScale: "100"
        run.googleapis.com/memory: "2Gi"
        run.googleapis.com/cpu: "2"
    spec:
      containerConcurrency: 80
      timeoutSeconds: 300
      serviceAccountName: cit-backend@your-project.iam.gserviceaccount.com
      containers:
      - image: gcr.io/your-project/cit-backend:latest
        ports:
        - containerPort: 4001
        env:
        - name: NODE_ENV
          value: "production"
        - name: PORT
          value: "4001"
        - name: DB_HOST
          value: "/cloudsql/your-project:region:cit-postgres"
        - name: DB_PORT
          value: "5432"
        - name: DB_NAME
          value: "cit"
        - name: REDIS_HOST
          value: "redis-instance-ip"
        - name: REDIS_PORT
          value: "6379"
        - name: CHROMA_HOST
          value: "chromadb-instance-ip"
        - name: CHROMA_PORT
          value: "8000"
        - name: FRONTEND_URL
          value: "https://cit.yourdomain.com"
        envFrom:
        - secretRef:
            name: cit-secrets
        resources:
          limits:
            memory: "2Gi"
            cpu: "2000m"
```

```yaml
# cloudrun/frontend.yaml
apiVersion: serving.knative.dev/v1
kind: Service
metadata:
  name: cit-frontend
  annotations:
    run.googleapis.com/ingress: all
spec:
  template:
    metadata:
      annotations:
        autoscaling.knative.dev/minScale: "1"
        autoscaling.knative.dev/maxScale: "50"
        run.googleapis.com/memory: "512Mi"
        run.googleapis.com/cpu: "1"
    spec:
      containerConcurrency: 100
      timeoutSeconds: 60
      containers:
      - image: gcr.io/your-project/cit-frontend:latest
        ports:
        - containerPort: 3000
        env:
        - name: NEXT_PUBLIC_API_URL
          value: "https://cit-backend-xyz.run.app"
        resources:
          limits:
            memory: "512Mi"
            cpu: "1000m"
```

### Cloud SQL (PostgreSQL)

```bash
# Create instance
gcloud sql instances create cit-postgres \
  --database-version=POSTGRES_16 \
  --tier=db-custom-2-7680 \
  --region=us-central1 \
  --storage-type=SSD \
  --storage-size=100GB \
  --enable-pgvector

# Create database
gcloud sql databases create cit --instance=cit-postgres

# Create user
gcloud sql users create cit --instance=cit-postgres --password=secure-password
```

### Memorystore (Redis)

```bash
gcloud redis instances create cit-redis \
  --size=2 \
  --region=us-central1 \
  --redis-version=redis_7_0 \
  --tier=standard
```

### Cloud Run Deployment

```bash
# Build and push
gcloud builds submit --tag gcr.io/your-project/cit-backend ./backend
gcloud builds submit --tag gcr.io/your-project/cit-frontend ./frontend

# Deploy
gcloud run services replace cloudrun/backend.yaml --region=us-central1
gcloud run services replace cloudrun/frontend.yaml --region=us-central1
```

---

## Monitoring & Observability

### Prometheus Metrics

Add to backend:

```typescript
// src/shared/metrics/metrics.service.ts
import { Injectable } from '@nestjs/common';
import { PrometheusModule, makeCounterProvider, makeHistogramProvider } from '@willsoto/nestjs-prometheus';

@Injectable()
export class MetricsService {
  static providers = [
    makeCounterProvider({
      name: 'cit_ingestion_total',
      help: 'Total number of repository ingestions',
      labelNames: ['status', 'repo_id'],
    }),
    makeCounterProvider({
      name: 'cit_queries_total',
      help: 'Total number of queries',
      labelNames: ['org_id', 'project_id', 'status'],
    }),
    makeHistogramProvider({
      name: 'cit_ingestion_duration_seconds',
      help: 'Ingestion duration in seconds',
      labelNames: ['repo_id'],
      buckets: [10, 30, 60, 120, 300, 600, 1800],
    }),
    makeHistogramProvider({
      name: 'cit_query_duration_seconds',
      help: 'Query duration in seconds',
      labelNames: ['org_id'],
      buckets: [0.1, 0.5, 1, 2, 5, 10, 30],
    }),
    makeCounterProvider({
      name: 'cit_tokens_used_total',
      help: 'Total tokens consumed',
      labelNames: ['org_id', 'model', 'type'],
    }),
    makeCounterProvider({
      name: 'cit_errors_total',
      help: 'Total errors',
      labelNames: ['service', 'error_type'],
    }),
  ];
}
```

### Grafana Dashboards

Key dashboards to create:

1. **Ingestion Pipeline**: Queue depth, throughput, duration, success rate
2. **Query Performance**: Latency percentiles, tokens/query, cache hit rate
3. **System Health**: CPU, memory, disk, network per service
4. **Business Metrics**: Active orgs, repos, queries/day, token costs
5. **Error Tracking**: Error rates by service, type, severity

### Logging

```yaml
# docker-compose logging
logging:
  driver: "json-file"
  options:
    max-size: "10m"
    max-file: "3"
```

For K8s, use **Loki + Promtail** or **Elasticsearch + Filebeat**:

```yaml
# k8s/logging.yaml (Promtail)
apiVersion: apps/v1
kind: DaemonSet
metadata:
  name: promtail
  namespace: monitoring
spec:
  selector:
    matchLabels:
      app: promtail
  template:
    metadata:
      labels:
        app: promtail
    spec:
      containers:
      - name: promtail
        image: grafana/promtail:2.9.0
        args:
        - -config.file=/etc/promtail/config.yml
        volumeMounts:
        - name: config
          mountPath: /etc/promtail
        - name: varlog
          mountPath: /var/log
      volumes:
      - name: config
        configMap:
          name: promtail-config
      - name: varlog
        hostPath:
          path: /var/log
```

---

## Cost Optimization

### Estimated Monthly Costs (AWS/GCP, us-central1)

| Component | Small (10 repos) | Medium (100 repos) | Large (1000 repos) |
|-----------|------------------|-------------------|-------------------|
| **PostgreSQL** | $50 (db-f1-micro) | $200 (db-custom-2-8GB) | $800 (db-custom-8-32GB) |
| **Redis** | $15 (basic) | $80 (standard 5GB) | $300 (standard 20GB) |
| **ChromaDB** | $20 (self-hosted) | $100 (3-node) | $500 (10-node) |
| **Compute (Backend)** | $30 (Cloud Run) | $150 (3 pods) | $800 (20 pods) |
| **Compute (Frontend)** | $5 (Cloud Run) | $20 (3 pods) | $100 (10 pods) |
| **Embeddings (OpenAI)** | $10 | $200 | $2,000 |
| **LLM (OpenAI)** | $50 | $500 | $5,000 |
| **Re-ranking (Cohere)** | $10 | $100 | $1,000 |
| **Storage (S3/GCS)** | $5 | $50 | $500 |
| **Total/Month** | **~$195** | **~$1,500** | **~$11,500** |

### Cost-Saving Tips

1. **Use Ollama for embeddings** - Eliminates OpenAI embedding costs (~$200-2000/mo)
2. **Enable query caching** - Reduces LLM calls by 30-60%
3. **Use spot/preemptible instances** for batch ingestion workers
4. **Implement token budgets** per org/project
5. **Use smaller models** (gpt-4o-mini vs gpt-4o)
6. **Batch embeddings** aggressively (500-1000 per request)
7. **Compress vectors** with product quantization (PQ)

---

## Security Checklist

- [ ] TLS 1.3 everywhere (ingress, services, databases)
- [ ] Secrets in Secret Manager / Vault (not ConfigMaps)
- [ ] Network policies restricting inter-service communication
- [ ] Pod Security Standards (restricted)
- [ ] Regular vulnerability scanning (Trivy, Grype)
- [ ] Dependency scanning (Dependabot, Renovate)
- [ ] WAF rules for API endpoints
- [ ] Rate limiting on auth endpoints
- [ ] Audit logging enabled for all mutations
- [ ] Backup encryption at rest
- [ ] Regular penetration testing

---

## Backup & Disaster Recovery

### PostgreSQL

```bash
# Automated daily backups (Cloud SQL)
gcloud sql backups describe --instance=cit-postgres

# Point-in-time recovery
gcloud sql instances clone cit-postgres cit-postgres-recovery \
  --point-in-time=2024-01-15T10:30:00Z
```

### ChromaDB

```bash
# Export collections
curl -X POST http://chromadb:8000/api/v1/collections/export

# Or use snapshots (if using managed ChromaDB)
```

### Object Storage

- Enable versioning on S3/GCS buckets
- Cross-region replication for DR
- Lifecycle policies for old backups

---

## CI/CD Pipeline

```yaml
# .github/workflows/deploy.yaml
name: Deploy to Production

on:
  push:
    branches: [main]
  release:
    types: [published]

jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: '20'
      - run: cd backend && npm ci --legacy-peer-deps
      - run: cd backend && npm run test:cov
      - run: cd frontend && npm ci --legacy-peer-deps
      - run: cd frontend && npm run lint

  build-backend:
    needs: test
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: docker/setup-buildx-action@v3
      - uses: docker/login-action@v3
        with:
          registry: gcr.io
          username: _json_key
          password: ${{ secrets.GCP_SA_KEY }}
      - uses: docker/build-push-action@v5
        with:
          context: ./backend
          push: true
          tags: gcr.io/${{ secrets.GCP_PROJECT }}/cit-backend:${{ github.sha }}
          cache-from: type=gha
          cache-to: type=gha,mode=max

  build-frontend:
    needs: test
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: docker/setup-buildx-action@v3
      - uses: docker/login-action@v3
        with:
          registry: gcr.io
          username: _json_key
          password: ${{ secrets.GCP_SA_KEY }}
      - uses: docker/build-push-action@v5
        with:
          context: ./frontend
          push: true
          tags: gcr.io/${{ secrets.GCP_PROJECT }}/cit-frontend:${{ github.sha }}
          build-args: |
            NEXT_PUBLIC_API_URL=https://api.cit.yourdomain.com

  deploy-staging:
    needs: [build-backend, build-frontend]
    runs-on: ubuntu-latest
    environment: staging
    steps:
      - run: |
          gcloud run services update cit-backend \
            --image gcr.io/${{ secrets.GCP_PROJECT }}/cit-backend:${{ github.sha }} \
            --region=us-central1
          gcloud run services update cit-frontend \
            --image gcr.io/${{ secrets.GCP_PROJECT }}/cit-frontend:${{ github.sha }} \
            --region=us-central1

  deploy-production:
    needs: deploy-staging
    runs-on: ubuntu-latest
    environment: production
    steps:
      - run: |
          # Blue-green or canary deployment
          gcloud run services update-traffic cit-backend \
            --to-revisions=cit-backend-${{ github.sha }}=100 \
            --region=us-central1
```