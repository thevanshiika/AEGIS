<<<<<<< HEAD
# AEGIS — Autonomous AI Decision & Execution System

AEGIS is a full-stack autonomous AI decision and execution platform powered by **Node.js + Express**, **React + TypeScript + Tailwind CSS**, and the **Google Gemini API (`gemini-4-hydrogen`)**.

It understands natural-language user goals, extracts structured objectives and constraints, scores tasks with a multi-criteria decision matrix, executes permission-checked tools on the server, verifies outcomes against explicit criteria, and dynamically replans when actions fail or are rejected.

## Architecture

- **Frontend (`src/`)**: React 19 + TypeScript + Tailwind CSS v4 dark operational console featuring:
  - **Command Center**: Conversational command interface (`Extract Goal & Plan` and `Conversational Query` modes), structured goal timeline, inline parameter inspection & approval gates, and a real-time Explainability & Verification Inspector.
  - **Decision Matrix**: Multi-criteria task prioritization ranked by Urgency (25%), Deadline Proximity (25%), Importance (25%), Resource Fit (15%), and Dependency Readiness (10%).
  - **Tool Registry & Governance**: Server-enforced permission tiers (`safe_read`, `elevated_write`, `restricted_external`) and configurable autonomy modes (`supervised`, `balanced`, `autonomous_safe`).
  - **Memory & Logs**: Persistent episodic/semantic/failure-lesson memory store, filterable execution audit logs, and a confined `./workspace` artifact viewer/downloader.
- **Backend (`server.ts` & `server/`)**:
  - `server/geminiEngine.ts`: Server-side `@google/genai` client (`gemini-4-hydrogen`) for structured goal extraction, outcome verification, failure diagnosis & replanning, and conversational command interpretation.
  - `server/decisionEngine.ts`: Deterministic weighted priority scoring and dependency-readiness evaluation.
  - `server/toolRegistry.ts`: Real tool executors with server-side approval verification, workspace path confinement, and SSRF protection for outbound network checks.
  - `server/memoryStore.ts`: Atomic JSON persistence (`data/aegis-state.json`) and confined `./workspace/` file storage.

## Local Setup

### Prerequisites
- Node.js `>= 22.0.0`
- npm `>= 10.0.0`
- A Gemini API key

### Installation & Running Locally

1. **Install dependencies**:
   ```bash
   npm install
   ```

2. **Configure environment variables**:
   Copy `.env.example` to `.env` and add your Gemini API key:
   ```bash
   cp .env.example .env
   ```
   Edit `.env`:
   ```env
   GEMINI_API_KEY="your-gemini-api-key"
   APP_URL="http://localhost:3000"
   ```

3. **Run in development mode** (Express + Vite middleware on port 3000):
   ```bash
   npm run dev
   ```
   Open `http://localhost:3000` in your browser.

4. **Build and run in production mode**:
   ```bash
   npm run build
   NODE_ENV=production npm start
   ```

## Safety & Permission Guardrails

- **Server-Side API Keys**: `GEMINI_API_KEY` is accessed exclusively on the Node.js backend (`process.env.GEMINI_API_KEY`) and is never exposed to the browser.
- **Human-in-the-Loop Approval Gates**: Under the default `balanced` autonomy policy, `elevated_write` and `restricted_external` tools (`workspace_write_artifact`, `memory_store_lesson`, `web_http_probe`, `webhook_dispatch`) pause at an approval gate where operators can inspect/edit parameters, approve execution, or reject to trigger dynamic replanning.
- **SSRF & Path Confinement**: Outbound HTTP probes block loopback, private, and link-local IP ranges (`127.0.0.1`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.169.254`, etc.), and workspace file reads/writes are strictly confined inside `./workspace/`.

## Testing Failure Recovery

You can verify real error handling, outcome verification, and dynamic replanning in two ways:
1. Click **Test Failure & Recovery** on a queued or gated step in the Goal Pipeline.
2. Submit the *"Test failure recovery on unreachable endpoint"* preset in the Command Interface and approve the probe to trigger a real DNS/HTTP failure, Gemini root-cause diagnosis, recovery step generation, and persistent memory lesson storage.
=======
# AEGIS
>>>>>>> cbbb8535a7f4c13ea3124b517e9f8bd50e6f3f24
