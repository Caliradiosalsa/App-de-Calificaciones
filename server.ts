import express, { Request, Response } from 'express';
import { createServer as createViteServer } from 'vite';
import http from 'http';
import fs from 'fs';
import path from 'path';
import {
  AppDatabaseState,
  INITIAL_CATEGORIES,
  INITIAL_CRITERIA,
  INITIAL_DANCERS,
  INITIAL_USERS,
} from './src/types/scoring.ts';

const DB_FILE = path.resolve(process.cwd(), 'server_db.json');

// Initialize in-memory state with persistence to server_db.json
let appState: AppDatabaseState = {
  users: INITIAL_USERS,
  categories: INITIAL_CATEGORIES,
  criteria: INITIAL_CRITERIA,
  dancers: INITIAL_DANCERS,
  scores: [],
  podiumVotes: [],
  debateMessages: [],
  version: 1,
};

// Try loading existing database if exists
if (fs.existsSync(DB_FILE)) {
  try {
    const raw = fs.readFileSync(DB_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.categories)) {
      appState = parsed;
      console.log('Loaded database from server_db.json');
    }
  } catch (err) {
    console.warn('Could not read server_db.json:', err);
  }
}

function persistState() {
  try {
    fs.writeFileSync(DB_FILE, JSON.stringify(appState, null, 2), 'utf-8');
  } catch (err) {
    console.error('Error persisting server_db.json:', err);
  }
}

async function startServer() {
  const app = express();
  const server = http.createServer(app);

  app.use(express.json({ limit: '10mb' }));

  // API Routes
  app.get('/api/health', (req: Request, res: Response) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  // Get full authoritative database state
  app.get('/api/state', (req: Request, res: Response) => {
    res.json(appState);
  });

  // Update full database state
  app.post('/api/state', (req: Request, res: Response) => {
    const incoming = req.body as AppDatabaseState;
    if (incoming && Array.isArray(incoming.categories)) {
      appState = {
        ...incoming,
        version: (incoming.version || appState.version || 0) + 1,
      };
      persistState();
      res.json({ success: true, version: appState.version });
    } else {
      res.status(400).json({ error: 'Formato de base de datos inválido' });
    }
  });

  // Login verification
  app.post('/api/auth/login', (req: Request, res: Response) => {
    const { username, password } = req.body;
    const user = appState.users.find((u) => u.username === username);
    if (!user) {
      res.status(401).json({ error: 'Usuario no encontrado' });
      return;
    }
    if (user.password && user.password !== password) {
      res.status(401).json({ error: 'Contraseña incorrecta' });
      return;
    }
    res.json({ success: true, user });
  });

  // Mount Vite middleware in development
  const isProduction = process.env.NODE_ENV === 'production';
  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req: Request, res: Response) => {
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  }

  const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`DanzaJuez server ready on http://0.0.0.0:${PORT}`);
  });
}

startServer();
