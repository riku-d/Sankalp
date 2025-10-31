// server/migrate_from_json_to_mongo.js
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');

const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/habit-tracker';
const DEFAULT_JSON = path.join(__dirname, 'data.json');
const inputPath = process.argv[2] || DEFAULT_JSON;

if (!fs.existsSync(inputPath)) {
  console.error('Input JSON not found:', inputPath);
  process.exit(1);
}

async function run() {
  await mongoose.connect(MONGODB_URI, { useNewUrlParser: true, useUnifiedTopology: true });

  const ProtocolSchema = new mongoose.Schema({
    _id: String, name: String, type: String, createdAt: Date
  });
  const CellSchema = new mongoose.Schema({
    protocolId: String, dateKey: String, value: Number, updatedAt: Date
  });
  const Protocol = mongoose.model('Protocol', ProtocolSchema);
  const Cell = mongoose.model('Cell', CellSchema);

  const raw = fs.readFileSync(inputPath, 'utf8');
  const data = JSON.parse(raw);

  // month context: data.month or env MONTH
  const monthCtx = data.month || process.env.MONTH;

  let protocolsImported = 0;
  let cellsImported = 0;

  for (const p of (data.protocols || [])) {
    const id = p.id || ('p_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2,7));
    const name = p.name || 'Unnamed';
    const type = p.type === 'daily' ? 'daily' : 'monthly';
    await Protocol.updateOne({ _id: id }, { $setOnInsert: { _id: id, name, type, createdAt: new Date() } }, { upsert: true });
    protocolsImported++;

    const days = p.days || {};
    for (const key of Object.keys(days)) {
      const rawVal = days[key];
      if (rawVal === null || rawVal === undefined) continue;
      const v = Number(rawVal);
      if (![1, -1].includes(v)) continue;

      let dateKey = key;
      if (/^\d+$/.test(String(key)) && type === 'monthly') {
        if (!monthCtx) {
          console.warn(`Skipping numeric day ${key} for protocol ${id} because month context missing. Provide data.month or env MONTH.`);
          continue;
        }
        const [y, m] = monthCtx.split('-');
        dateKey = `${y}-${m}-${String(key).padStart(2,'0')}`;
      }

      await Cell.updateOne({ protocolId: id, dateKey }, { $set: { value: v, updatedAt: new Date() } }, { upsert: true });
      cellsImported++;
    }
  }

  console.log(`Imported protocols: ${protocolsImported}, cells: ${cellsImported}`);
  await mongoose.disconnect();
  process.exit(0);
}

run().catch(err => {
  console.error('Migration error', err);
  process.exit(1);
});
