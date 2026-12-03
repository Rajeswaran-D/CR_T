# ---------------------------------------------------------------------------
# Stage 1: Build React Frontend
# ---------------------------------------------------------------------------
FROM node:22-alpine AS frontend-builder

WORKDIR /app

# Accept build-time variables for frontend bundle configuration
ARG VITE_STORAGE_PROVIDER=local
ARG VITE_STORAGE_API_BASE_URL=/api
ARG VITE_ORGANIZATION_ID=circor-flow-technologies

ENV VITE_STORAGE_PROVIDER=${VITE_STORAGE_PROVIDER} \
    VITE_STORAGE_API_BASE_URL=${VITE_STORAGE_API_BASE_URL} \
    VITE_ORGANIZATION_ID=${VITE_ORGANIZATION_ID}

COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build

# ---------------------------------------------------------------------------
# Stage 2: Production Python FastAPI Runtime
# ---------------------------------------------------------------------------
FROM python:3.12-slim AS runner

WORKDIR /app

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=5000

# Install dependencies
COPY backend/requirements.txt ./backend/
RUN pip install --no-cache-dir -r backend/requirements.txt

# Copy built frontend assets from Stage 1
COPY --from=frontend-builder /app/dist ./dist

# Copy backend application files
COPY backend ./backend
COPY database ./database
COPY scripts ./scripts
COPY run.py start_backend.py ./

EXPOSE 5000

# Start unified FastAPI server (serves frontend + REST API + MySQL adapter)
CMD ["python", "run.py"]
