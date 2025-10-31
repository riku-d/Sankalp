// server/index.js
require('dotenv').config();
const express = require('express');
const cors = require('cors');
const http = require('http');
const { Server } = require('socket.io');
const mongoose = require('mongoose');
const path = require('path');

const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/habit-tracker';
const PORT = process.env.PORT || 4000;

async function main() {
  // connect to MongoDB (no deprecated options)
  await mongoose.connect(MONGODB_URI);

  // Schemas
  const ProtocolSchema = new mongoose.Schema({
    _id: { type: String }, // use our custom IDs (p_...)
    name: { type: String, required: true },
    type: { type: String, enum: ['monthly', 'daily'], required: true },
    // scope: null (global), 'YYYY-MM' (monthly-scoped), 'YYYY-MM-DD' (daily-scoped)
    scope: { type: String, default: null },
    createdAt: { type: Date, default: Date.now },
  }, { versionKey: false });

  ProtocolSchema.index({ scope: 1 });

  const CellSchema = new mongoose.Schema({
    protocolId: { type: String, required: true, ref: 'Protocol' },
    dateKey: { type: String, required: true }, // YYYY-MM-DD
    value: { type: Number, enum: [1, -1], required: true },
    updatedAt: { type: Date, default: Date.now },
  }, { versionKey: false });

  CellSchema.index({ protocolId: 1, dateKey: 1 }, { unique: true });
  CellSchema.index({ dateKey: 1 });

  const Protocol = mongoose.model('Protocol', ProtocolSchema);
  const Cell = mongoose.model('Cell', CellSchema);

  // Express + Socket.io
  const app = express();
  const server = http.createServer(app);
  const io = new Server(server, { cors: { origin: '*' } });

  // middleware
  app.use(cors()); // during development allow all origins; restrict in production
  app.use(express.json());

  // request logger for debugging
  app.use((req, res, next) => {
    console.log(`[${new Date().toISOString()}] ${req.method} ${req.url} body=${JSON.stringify(req.body || {})}`);
    next();
  });

  // Utility: convert DB protocol doc to client shape
  const protocolToClient = (doc, daysMap = {}) => ({
    id: doc._id,
    name: doc.name,
    type: doc.type,
    scope: doc.scope === undefined ? null : doc.scope,
    created_at: doc.createdAt,
    days: daysMap,
  });

  // GET /api/state?mode=monthly&month=YYYY-MM
  // GET /api/state?mode=daily&date=YYYY-MM-DD
  app.get('/api/state', async (req, res) => {
    try {
      const mode = req.query.mode || 'monthly';
      if (mode === 'monthly') {
        const month = req.query.month;
        if (!month) return res.status(400).json({ error: 'month query param required for monthly mode' });

        // fetch protocols that are global (scope null) OR scoped to this month
        const protocols = await Protocol.find({
          type: 'monthly',
          $or: [{ scope: null }, { scope: month }]
        }).lean();

        // fetch all cells for that month
        const monthPrefix = `${month}-`; // e.g. '2025-10-'
        const rows = await Cell.find({ dateKey: { $regex: `^${monthPrefix}` } }).lean();

        // group by protocolId
        const grouped = {};
        for (const r of rows) {
          grouped[r.protocolId] = grouped[r.protocolId] || {};
          grouped[r.protocolId][r.dateKey] = r.value;
        }

        const result = protocols.map(p => protocolToClient(p, grouped[p._id] || {}));
        return res.json({ mode: 'monthly', month, protocols: result });
      } else if (mode === 'daily') {
        const date = req.query.date;
        if (!date) return res.status(400).json({ error: 'date query param required for daily mode' });

        // fetch protocols that are global (scope null) OR scoped to this date
        const protocols = await Protocol.find({
          type: 'daily',
          $or: [{ scope: null }, { scope: date }]
        }).lean();

        // fetch all cells for that date
        const rows = await Cell.find({ dateKey: date }).lean();

        const grouped = {};
        for (const r of rows) {
          grouped[r.protocolId] = grouped[r.protocolId] || {};
          grouped[r.protocolId][r.dateKey] = r.value;
        }

        const result = protocols.map(p => protocolToClient(p, grouped[p._id] || {}));
        return res.json({ mode: 'daily', date, protocols: result });
      } else {
        return res.status(400).json({ error: 'invalid mode' });
      }
    } catch (err) {
      console.error('GET /api/state error', err);
      return res.status(500).json({ error: 'internal error' });
    }
  });

  // POST /api/protocol { name, type, scope? }
  app.post('/api/protocol', async (req, res) => {
    try {
      let { name, type, scope } = req.body || {};
      if (!name || typeof name !== 'string' || !name.trim()) {
        console.warn('POST /api/protocol bad request - missing name. body=', req.body);
        return res.status(400).json({ error: 'Invalid payload: name required' });
      }
      if (!type || !['monthly', 'daily'].includes(type)) type = 'monthly';

      // validate scope if provided
      if (scope) {
        if (type === 'monthly') {
          if (!/^\d{4}-\d{2}$/.test(scope)) return res.status(400).json({ error: 'Invalid scope for monthly - expected YYYY-MM' });
        } else {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(scope)) return res.status(400).json({ error: 'Invalid scope for daily - expected YYYY-MM-DD' });
        }
      } else {
        scope = null;
      }

      const id = 'p_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);

      const doc = new Protocol({ _id: id, name: name.trim(), type, scope });
      try {
        await doc.save();
      } catch (saveErr) {
        console.error('DB save error for new protocol:', saveErr && saveErr.message, saveErr);
        if (saveErr && saveErr.name === 'MongoServerError' && saveErr.code === 11000) {
          return res.status(409).json({ error: 'Protocol ID conflict (try again)' });
        }
        return res.status(500).json({ error: 'Database error while creating protocol' });
      }

      const clientObj = protocolToClient(doc, {});
      try {
        io.emit('protocol_added', clientObj);
      } catch (emitErr) {
        console.warn('Socket emit failed for protocol_added:', emitErr && emitErr.message);
      }

      console.log('Protocol created:', clientObj);
      return res.status(201).json(clientObj);
    } catch (err) {
      console.error('POST /api/protocol unhandled error:', err && err.stack ? err.stack : err);
      return res.status(500).json({ error: 'internal server error' });
    }
  });

  // DELETE /api/protocol/:id
  app.delete('/api/protocol/:id', async (req, res) => {
    try {
      const id = req.params.id;
      if (!id) return res.status(400).json({ error: 'protocol id required' });
      const found = await Protocol.findById(id);
      if (!found) return res.status(404).json({ error: 'not found' });
      await Cell.deleteMany({ protocolId: id });
      await Protocol.deleteOne({ _id: id });
      io.emit('protocol_removed', { id });
      return res.json({ ok: true });
    } catch (err) {
      console.error('DELETE /api/protocol error', err);
      return res.status(500).json({ error: 'internal error' });
    }
  });

  // POST /api/cell { protocolId, date, value } (value: 1 or -1, null to delete)
  app.post('/api/cell', async (req, res) => {
    try {
      const { protocolId, date, value } = req.body || {};
      if (!protocolId || !date) return res.status(400).json({ error: 'protocolId and date required' });

      const proto = await Protocol.findById(protocolId);
      if (!proto) return res.status(404).json({ error: 'protocol not found' });

      if (value === null || value === undefined) {
        await Cell.deleteOne({ protocolId, dateKey: date });
        io.emit('cell_updated', { protocolId, dateKey: date, value: null });
        return res.json({ ok: true });
      }

      const v = Number(value);
      if (![1, -1].includes(v)) return res.status(400).json({ error: 'value must be 1 or -1' });

      await Cell.updateOne(
        { protocolId, dateKey: date },
        { $set: { value: v, updatedAt: new Date() } },
        { upsert: true }
      );

      io.emit('cell_updated', { protocolId, dateKey: date, value: v });
      return res.json({ ok: true });
    } catch (err) {
      console.error('POST /api/cell error', err);
      return res.status(500).json({ error: 'internal error' });
    }
  });

  // health
  app.get('/health', (req, res) => res.json({ ok: true }));

  // Socket handlers
  io.on('connection', async (socket) => {
    console.log('client connected', socket.id);

    try {
      // send minimal state (all protocols). Clients should filter by scope when handling 'state'.
      const protocols = await Protocol.find().lean();
      socket.emit('state', { protocols: protocols.map(p => protocolToClient(p, {})) });
    } catch (e) {
      console.error('error sending initial state', e);
    }

    socket.on('update_monthly', async (payload) => {
      try {
        const { month, protocolId, day, value } = payload || {};
        if (!month || !protocolId || typeof day === 'undefined') return;
        const dateKey = `${month}-${String(day).padStart(2, '0')}`;

        if (value === null || value === undefined) {
          await Cell.deleteOne({ protocolId, dateKey });
          io.emit('cell_updated', { protocolId, dateKey, value: null });
          return;
        }

        const v = Number(value);
        if (![1, -1].includes(v)) return;

        await Cell.updateOne(
          { protocolId, dateKey },
          { $set: { value: v, updatedAt: new Date() } },
          { upsert: true }
        );
        io.emit('cell_updated', { protocolId, dateKey, value: v });
      } catch (err) {
        console.error('socket update_monthly error', err);
      }
    });

    socket.on('update_daily', async (payload) => {
      try {
        const { date, protocolId, value } = payload || {};
        if (!date || !protocolId) return;
        const dateKey = date;

        if (value === null || value === undefined) {
          await Cell.deleteOne({ protocolId, dateKey });
          io.emit('cell_updated', { protocolId, dateKey, value: null });
          return;
        }

        const v = Number(value);
        if (![1, -1].includes(v)) return;

        await Cell.updateOne(
          { protocolId, dateKey },
          { $set: { value: v, updatedAt: new Date() } },
          { upsert: true }
        );
        io.emit('cell_updated', { protocolId, dateKey, value: v });
      } catch (err) {
        console.error('socket update_daily error', err);
      }
    });

    socket.on('disconnect', () => {
      console.log('client disconnected', socket.id);
    });
  });

  // robust graceful shutdown
  let shuttingDown = false;

  async function closeIo() {
    return new Promise((resolve) => {
      try {
        io.close(() => {
          console.log('Socket.IO closed.');
          resolve();
        });
        setTimeout(resolve, 2000);
      } catch (err) {
        console.warn('Error closing Socket.IO:', err && err.message);
        resolve();
      }
    });
  }

  async function closeServer() {
    return new Promise((resolve) => {
      try {
        server.close((err) => {
          if (err) {
            console.error('Error closing HTTP server:', err);
            resolve(false);
          } else {
            console.log('HTTP server closed.');
            resolve(true);
          }
        });
        setTimeout(() => {
          console.warn('server.close timed out, forcing resolve.');
          resolve(false);
        }, 3000);
      } catch (err) {
        console.warn('Error calling server.close:', err && err.message);
        resolve(false);
      }
    });
  }

  async function gracefulShutdown(signal) {
    if (shuttingDown) {
      console.log('Already shutting down — ignoring additional signal:', signal);
      return;
    }
    shuttingDown = true;

    console.log(`Shutting down... (signal: ${signal})`);

    const FORCE_EXIT_MS = 5000;
    const forceExit = setTimeout(() => {
      console.error(`Graceful shutdown timed out after ${FORCE_EXIT_MS}ms — forcing exit.`);
      process.exit(1);
    }, FORCE_EXIT_MS);

    try {
      await closeIo();
      await closeServer();

      try {
        await mongoose.disconnect();
        console.log('Mongoose disconnected.');
      } catch (mErr) {
        console.warn('Error disconnecting mongoose:', mErr && mErr.message);
      }

      clearTimeout(forceExit);
      console.log('Shutdown complete — exiting.');
      process.exit(0);
    } catch (err) {
      console.error('Error during graceful shutdown:', err);
      clearTimeout(forceExit);
      process.exit(1);
    }
  }

  process.on('SIGINT', () => gracefulShutdown('SIGINT'));
  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));

  process.on('uncaughtException', (err) => {
    console.error('uncaughtException', err && err.stack ? err.stack : err);
    gracefulShutdown('uncaughtException');
  });

  process.on('unhandledRejection', (reason) => {
    console.error('unhandledRejection', reason);
    gracefulShutdown('unhandledRejection');
  });

  server.listen(PORT, () => console.log(`Server listening on ${PORT}`));
}

main().catch(err => {
  console.error('Fatal error starting server:', err);
  process.exit(1);
});
