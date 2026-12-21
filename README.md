# CIRCOR Flow Technologies — Project E2E Tracker

<p align="center">
  <strong>End-to-End Manufacturing & Order Lifecycle Tracking System</strong><br/>
  Track purchase orders from customer PO intake through engineering, sub-supplier procurement, shop-floor machining, quality inspection, and final dispatch — powered by a unified <strong>React + FastAPI + MySQL</strong> stack.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Frontend-React%2019%20%2B%20TypeScript-61DAFB?logo=react&logoColor=black" alt="React 19 + TypeScript" />
  <img src="https://img.shields.io/badge/Build-Vite%208%20%2B%20Tailwind%20v4-646CFF?logo=vite&logoColor=white" alt="Vite 8 + Tailwind v4" />
  <img src="https://img.shields.io/badge/Backend-Python%20FastAPI-009688?logo=fastapi&logoColor=white" alt="FastAPI" />
  <img src="https://img.shields.io/badge/Database-MySQL%208%20(PyMySQL)-4479A1?logo=mysql&logoColor=white" alt="MySQL 8" />
</p>

---

## Overview

**CIRCOR Project E2E Tracker** manages complex engineered-to-order manufacturing lifecycles by **Order Number** (e.g., `DM24006L`) across multi-line orders, role-based milestone execution, baseline governance, delay root-cause tracking, and automated Excel/CSV bulk ingestion.

### Key Capabilities

- **14-Stage Manufacturing Pipeline:** End-to-end milestone tracking across Customer PO, CORB Release, Baseline Review & Planning, BOM Release, Work Order / Long Leads, Sub-Supplier PO, Material Receipt (GRN), Machining, Assembly, FG, Customer Inspection, Painting, IRN, and Final Shipment & Dispatch.
- **Multi-Product Line Orders:** Independent milestone timelines, lead-time aggregation, per-line delay attribution, and product-wise baseline revision switching.
- **Smart Multi-Sheet Bulk Import:** Parses single-sheet CSVs and multi-sheet `.xlsx` workbooks (including 2-tier merged tracker headers, `Order Number` / `Project No` priority, status-bridged stage detection, backdate validation, and automatic skipping of non-order cover/summary sheets).
- **Baseline & Governance Controls:** Configurable stage duration templates, governance thresholds (at-risk / delayed days), baseline revision approval workflows, and acceleration/delay variance tracking.
- **Single-Source MySQL Persistence:** Organization-scoped tenant isolation, shared-state synchronization, audit logging, product catalog master with raw materials, and cancellation/delete workflows.

---

## Architecture

The FastAPI backend serves both the REST API (`/api/*`) and the built React production bundle (`dist/`) from a single Python server process, backed by MySQL 8.

```mermaid
flowchart LR
    Browser["React 19 UI (Vite / Tailwind v4)"] -->|"/api/* (JSON + Org Header)"| API["FastAPI Backend (Python)"]
    API -->|"Static Assets"| Dist["dist/ Production Bundle"]
    API -->|"PyMySQL (TLS/SSL)"| DB[("MySQL 8 Database")]
```

---

## 14-Stage Manufacturing Lifecycle

| Stage | Milestone | Owner / Focus |
| :---: | :--- | :--- |
| **1** | Customer Purchase Order (PO) | Order intake, PO date, contractual delivery target |
| **2** | CORB Release | Contract & order review |
| **3** | Baseline Review & Planning | PM baseline approval & schedule alignment |
| **4** | BOM Release | Engineering Bill of Materials release |
| **5** | Work Order Release | Work order & PO Long Leads initiation |
| **6** | Sub-Supplier PO | Raw material ordering, procurement lead time & supplier tracking |
| **7** | Material Receipt (GRN) | Material receipt & incoming inspection status |
| **8** | Machining | In-house machining operations |
| **9** | Assembly | Valve / product assembly |
| **10** | FG | Finished Goods readiness |
| **11** | Customer Inspection | Witness / customer QA inspection |
| **12** | Painting | Surface treatment & painting |
| **13** | IRN | Inspection Release Note / Test Report |
| **14** | Final Shipment & Dispatch | Packing, dispatch & delivery completion |

---

## Quick Start

### 1. Configure Environment

Copy `.env.example` to `.env` (or `.env.local`) and fill in your MySQL credentials:

```env
VITE_STORAGE_PROVIDER=organization-api
VITE_STORAGE_API_BASE_URL=/api
VITE_ORGANIZATION_ID=local-development

MYSQL_HOST=localhost
MYSQL_PORT=3306
MYSQL_DATABASE=cft_tracker
MYSQL_USER=cft_app
MYSQL_PASSWORD=your-password
```

> **Note:** Initialize the database schema using [`database/mysql-schema.sql`](database/mysql-schema.sql). For cloud MySQL (e.g., Aiven / AWS RDS), set `MYSQL_SSL_CA_PATH` or `MYSQL_SSL_CA`.

### 2. Run in Production / Single-Server Mode (Python Only)

```bash
# Install Python dependencies
pip install -r backend/requirements.txt

# Start FastAPI + prebuilt React UI on port 5000
python run.py
# or: python start_backend.py
```

Open **`http://127.0.0.1:5000/`** in your browser.

### 3. Frontend Development Mode (Vite HMR)

```bash
# Install Node dependencies
npm install

# Start Vite dev server (or both frontend + backend together)
npm run dev
# or: npm run start:all
```

---

## Scripts & API Reference

### NPM Scripts (`package.json`)

| Command | Description |
| :--- | :--- |
| `npm run dev` | Start Vite development server with HMR |
| `npm run build` | Type-check (`tsc -b`) and build production bundle to `dist/` |
| `npm run start:all` | Launch both frontend and backend via `scripts/start_all.py` |
| `npm run start` | Start Python FastAPI backend (`start_backend.py`) |
| `npm run db:check` | Verify local database connectivity (`scripts/check_local_db.py`) |
| `npm run db:data` | Inspect database contents (`scripts/inspect_db_data.py`) |
| `npm run test:backend` | Run backend API tests (`backend/test_api.py`) |
| `npm run lint` | Run `oxlint` across the codebase |

### Core Backend Endpoints (`backend/main.py`)

- `GET /api/health` & `GET /api/db/status` — Service & MySQL health diagnostics
- `GET/PUT /api/shared-state` — Organization-scoped application state sync
- `GET/POST/PUT/DELETE /api/orders` — Purchase order & milestone CRUD
- `GET/POST /api/products` — Product catalog & raw materials management
- `GET/POST /api/templates` — Category schedule templates
- `GET/PUT /api/config` — Governance & threshold configuration
- `GET/POST /api/audit-log` — Audit trail persistence
- `GET /api/rectifications` & `GET/POST /api/cancellations` — Delay rectifications & order cancellations

---

## Project Structure

```text
CR_T/
├── backend/                 # Python FastAPI server, MySQL adapter, security & tests
│   ├── main.py              # API routes & static frontend serving
│   ├── mysql_adapter.py     # PyMySQL persistence layer
│   ├── security.py          # Org validation, rate limiting & input sanitization
│   └── requirements.txt     # Python dependencies
├── database/                # MySQL 8 schema definitions (mysql-schema.sql)
├── scripts/                 # Startup & DB inspection utilities
├── src/
│   ├── components/          # Role views, modals (BulkImportModal, BaselineRevisionModal, etc.)
│   ├── services/            # csvImportService, calculationEngine, storage adapters
│   └── data/                # Stage definitions & initial structures
├── run.py / start_backend.py
└── package.json
```
