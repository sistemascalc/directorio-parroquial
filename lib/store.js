'use strict';
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { addressKey } = require('./normalize');
const ParishRepair = require('../renderer/parish-repair');

const groups = ['parishes', 'addresses'];
const clone = value => JSON.parse(JSON.stringify(value));
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function timestamp(value) {
  const text = value instanceof Date ? value.toISOString() : String(value || '');
  const millis = Date.parse(text);
  if (!Number.isFinite(millis)) return 0n;
  const fraction = (text.match(/\.(\d+)/)?.[1] || '').padEnd(6, '0');
  return BigInt(millis) * 1000n + BigInt(fraction.slice(3, 6) || '0');
}

function deduplicate(input) {
  // La identidad de una parroquia es su ID. Nunca se fusionan parroquias por
  // nombre ni por domicilio. Solo se eliminan domicilios idénticos dentro de
  // la misma parroquia.
  const data = clone(input);
  const seen = new Map();
  const kept = [];
  for (const row of data.addresses) {
    const key = addressKey('addresses', row);
    const existing = key && seen.get(key);
    if (!existing) {
      kept.push(row);
      if (key) seen.set(key, row);
      continue;
    }
    for (const [field, value] of Object.entries(row)) {
      if (field !== 'id' && (existing[field] == null || existing[field] === '')) existing[field] = value;
    }
  }
  data.addresses = kept;
  return data;
}

function validateSnapshot(data) {
  if (!data || JSON.stringify(data).length > 20_000_000) throw Error('Directorio inválido o demasiado grande.');
  for (const kind of groups) {
    if (!Array.isArray(data[kind])) throw Error('Directorio inválido.');
    const ids = new Set();
    for (const record of data[kind]) {
      if (!record || typeof record.id !== 'string' || !/^[a-zA-Z0-9_-]{1,160}$/.test(record.id) || ids.has(record.id)) {
        throw Error('Identificador inválido o repetido.');
      }
      ids.add(record.id);
    }
  }
  return clone(data);
}

function snapshotScore(data) {
  return (data?.parishes?.length || 0) * 10 + (data?.addresses?.length || 0);
}

function mergeSnapshots(recovery, current, tombstones = new Set()) {
  const merged = { parishes: [], addresses: [] };
  for (const kind of groups) {
    const map = new Map();
    for (const record of recovery?.[kind] || []) {
      if (!record?.id || tombstones.has(`${kind}:${record.id}`)) continue;
      map.set(record.id, clone(record));
    }
    // Los datos visibles más recientes de esta computadora tienen prioridad.
    for (const record of current?.[kind] || []) {
      if (record?.id) map.set(record.id, clone(record));
    }
    merged[kind] = [...map.values()];
  }
  return merged;
}

class Store {
  constructor(directory) {
    fs.mkdirSync(directory, { recursive: true });
    this.directory = directory;
    this.snapshotFile = path.join(directory, 'directory-current.json');
    this.db = new DatabaseSync(path.join(directory, 'directory.sqlite'));
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS records(kind TEXT, id TEXT, body TEXT NOT NULL, PRIMARY KEY(kind,id));
      CREATE TABLE IF NOT EXISTS outbox(seq INTEGER PRIMARY KEY AUTOINCREMENT, op_id TEXT UNIQUE, kind TEXT, id TEXT, patch TEXT, deleted INTEGER, base TEXT, created_at TEXT);
      CREATE TABLE IF NOT EXISTS conflicts(id INTEGER PRIMARY KEY, created_at TEXT, body TEXT);
      PRAGMA user_version=1;`);
    if (!this.meta('device')) this.setMeta('device', randomUUID());

    // Si una actualización dejó una base vacía, recupera la copia durable o el
    // respaldo más completo antes de que la interfaz lea el directorio.
    this.recoverIfNeeded();
    this.repairKnownParishes();
    if (this.meta('initialized')) this.persistSnapshot();
  }

  meta(key) {
    return this.db.prepare('SELECT value FROM meta WHERE key=?').get(key)?.value;
  }

  setMeta(key, value) {
    this.db.prepare('INSERT OR REPLACE INTO meta VALUES (?,?)').run(key, String(value));
  }

  transaction(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  remote(kind, id) {
    const row = this.db.prepare('SELECT body FROM records WHERE kind=? AND id=?').get(kind, id);
    return row ? JSON.parse(row.body) : null;
  }

  pending() {
    return this.db.prepare('SELECT * FROM outbox ORDER BY seq').all().map(row => ({ ...row, patch: JSON.parse(row.patch) }));
  }

  count() {
    return Number(this.db.prepare('SELECT count(*) AS n FROM outbox').get().n || 0);
  }

  conflictRows() {
    return this.db.prepare('SELECT id,created_at,body FROM conflicts ORDER BY id').all().map(row => {
      try { return { ...row, parsed: JSON.parse(row.body) }; }
      catch { return { ...row, parsed: {} }; }
    });
  }

  snapshot() {
    const maps = Object.fromEntries(groups.map(kind => [kind, new Map()]));
    for (const { body } of this.db.prepare('SELECT body FROM records').all()) {
      const record = JSON.parse(body);
      maps[record.kind].set(record.id, record);
    }

    // Un conflicto conserva visualmente la edición local, aunque la operación ya
    // salió de la cola. Así la sincronización nunca hace que un cambio desaparezca.
    for (const conflict of this.conflictRows()) {
      const op = conflict.parsed?.operation || {};
      if (!groups.includes(op.kind) || !op.id) continue;
      const current = maps[op.kind].get(op.id) || { id: op.id, kind: op.kind, data: { id: op.id } };
      // Un borrado remoto es definitivo frente a una edición local antigua.
      if (current.deleted_at && !op.deleted) continue;
      maps[op.kind].set(op.id, {
        ...current,
        data: { ...current.data, ...(op.patch || {}), id: op.id },
        deleted_at: op.deleted ? conflict.created_at : current.deleted_at,
        _localConflict: true
      });
    }

    // Las operaciones pendientes son posteriores a los conflictos archivados.
    for (const op of this.pending()) {
      const current = maps[op.kind].get(op.id) || { id: op.id, kind: op.kind, data: { id: op.id } };
      maps[op.kind].set(op.id, {
        ...current,
        data: { ...current.data, ...op.patch, id: op.id },
        deleted_at: op.deleted ? op.created_at : current.deleted_at
      });
    }

    const aliases = new Map([...maps.parishes.values()].filter(record => record.merged_into).map(record => [record.id, record.merged_into]));
    const resolve = id => {
      const seen = new Set();
      while (aliases.has(id) && !seen.has(id)) {
        seen.add(id);
        id = aliases.get(id);
      }
      return id;
    };

    const result = Object.fromEntries(groups.map(kind => [
      kind,
      [...maps[kind].values()]
        .filter(record => !record.deleted_at)
        .map(record => ({ ...record.data, id: record.id, _syncUpdatedAt: record.updated_at || null }))
    ]));
    result.addresses = result.addresses.map(record => ({ ...record, parishId: resolve(record.parishId) }));
    return result;
  }

  readSnapshotFile(filename) {
    try {
      const raw = JSON.parse(fs.readFileSync(filename, 'utf8'));
      const data = raw?.data && Array.isArray(raw.data.parishes) ? raw.data : raw;
      return validateSnapshot(data);
    } catch {
      return null;
    }
  }

  recoveryCandidates() {
    const candidates = [];
    const add = (file, source) => {
      const data = this.readSnapshotFile(file);
      if (data) candidates.push({ file, source, data, score: snapshotScore(data) });
    };
    add(this.snapshotFile, 'copia durable');
    add(path.join(this.directory, 'before-sqlite-migration.json'), 'respaldo de migración');
    const folder = path.join(this.directory, 'sync-backups');
    try {
      const files = fs.readdirSync(folder)
        .filter(name => name.endsWith('.json'))
        .sort()
        .reverse()
        .slice(0, 100);
      for (const name of files) add(path.join(folder, name), 'respaldo automático');
    } catch {}
    return candidates.sort((a, b) => b.score - a.score);
  }

  tombstones() {
    const deleted = new Set();
    for (const { body } of this.db.prepare('SELECT body FROM records').all()) {
      try {
        const record = JSON.parse(body);
        if (record.deleted_at) deleted.add(`${record.kind}:${record.id}`);
      } catch {}
    }
    for (const op of this.pending()) if (op.deleted) deleted.add(`${op.kind}:${op.id}`);
    for (const conflict of this.conflictRows()) {
      const op = conflict.parsed?.operation;
      if (op?.deleted) deleted.add(`${op.kind}:${op.id}`);
    }
    return deleted;
  }

  recoverIfNeeded() {
    const initialized = !!this.meta('initialized');
    const current = initialized ? this.snapshot() : { parishes: [], addresses: [] };
    const best = this.recoveryCandidates()[0];
    if (!best) return false;

    const currentScore = snapshotScore(current);
    const currentParishes = current.parishes.length;
    const bestParishes = best.data.parishes.length;
    const shouldRecover = !initialized
      ? best.score > 0
      : currentScore === 0 && best.score > 0 || currentParishes < 5 && bestParishes >= 50 && bestParishes >= currentParishes + 20;
    if (!shouldRecover) return false;

    const merged = mergeSnapshots(best.data, current, this.tombstones());
    if (snapshotScore(merged) <= currentScore) return false;

    if (initialized) this.backup('antes-de-recuperacion');
    this.commit({ before: current, after: merged, initialize: !initialized });
    this.setMeta('last_recovery', JSON.stringify({ at: new Date().toISOString(), source: best.source, file: best.file }));
    return true;
  }

  persistSnapshot(data = this.snapshot()) {
    const tmp = this.snapshotFile + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ savedAt: new Date().toISOString(), data }, null, 2));
    fs.renameSync(tmp, this.snapshotFile);
    this.setMeta('last_good_parishes', data.parishes.length);
    this.setMeta('last_good_addresses', data.addresses.length);
  }

  initialize(data, legacyBase) {
    if (this.meta('initialized')) {
      this.recoverIfNeeded();
      this.repairKnownParishes();
      const current = this.snapshot();
      this.persistSnapshot(current);
      return current;
    }

    // Antes de sembrar el directorio incluido, intenta recuperar una copia real.
    if (this.recoverIfNeeded()) return this.snapshot();

    validateSnapshot(data);
    const backup = path.join(this.directory, 'before-sqlite-migration.json');
    if (!fs.existsSync(backup)) fs.writeFileSync(backup, JSON.stringify(data, null, 2), { flag: 'wx' });
    const removed = [];
    if (legacyBase) {
      for (const kind of groups) {
        const ids = new Set(data[kind].map(record => record.id));
        for (const record of legacyBase[kind] || []) if (!ids.has(record.id)) removed.push({ kind, id: record.id });
      }
    }
    this.commit({ before: { parishes: [], addresses: [] }, after: deduplicate(data), initialize: true, removed });
    this.repairKnownParishes();
    const current = this.snapshot();
    this.persistSnapshot(current);
    return current;
  }

  commit({ before, after, initialize = false, removed = [] }) {
    validateSnapshot(before);
    validateSnapshot(after);
    const changed = removed.length > 0 || groups.some(kind => !equal(before[kind], after[kind]));
    if (changed && !initialize) this.backup('antes-de-cambio');

    this.transaction(() => {
      for (const kind of groups) {
        const old = new Map(before[kind].map(record => [record.id, record]));
        const next = new Map(after[kind].map(record => [record.id, record]));
        for (const id of new Set([...old.keys(), ...next.keys()])) {
          const previous = old.get(id);
          const current = next.get(id);
          if (equal(previous, current)) continue;
          const patch = {};
          if (current) {
            for (const field of new Set([...Object.keys(previous || {}), ...Object.keys(current)])) {
              if (field !== 'id' && field !== '_syncUpdatedAt' && !equal(previous?.[field], current[field])) {
                patch[field] = current[field] === undefined ? null : current[field];
              }
            }
          }
          this.db.prepare('INSERT INTO outbox(op_id,kind,id,patch,deleted,base,created_at) VALUES (?,?,?,?,?,?,?)')
            .run(randomUUID(), kind, id, JSON.stringify(patch), current ? 0 : 1, previous?._syncUpdatedAt || null, new Date().toISOString());
        }
      }
      for (const record of removed) {
        this.db.prepare('INSERT INTO outbox(op_id,kind,id,patch,deleted,base,created_at) VALUES (?,?,?,?,?,?,?)')
          .run(randomUUID(), record.kind, record.id, '{}', 1, null, new Date().toISOString());
      }
      if (initialize) this.setMeta('initialized', '1');
    });

    const current = this.snapshot();
    this.persistSnapshot(current);
    return current;
  }

  repairKnownParishes() {
    if (this._repairing || !this.meta('initialized')) return { changed: false, repaired: [] };
    const before = this.snapshot();
    const after = clone(before);
    const result = ParishRepair.apply(after);
    if (!result.changed) return result;
    this._repairing = true;
    try {
      this.commit({ before, after });
      this.setMeta('known_repairs', JSON.stringify({ version: '1.3.8', at: new Date().toISOString(), repaired: result.repaired }));
    } finally {
      this._repairing = false;
    }
    return result;
  }

  receive(rows) {
    this.transaction(() => {
      for (const record of rows) {
        if (!groups.includes(record.kind)) throw Error('Respuesta remota inválida.');
        const current = this.remote(record.kind, record.id);
        if (!current || timestamp(record.updated_at) >= timestamp(current.updated_at)) {
          this.db.prepare('INSERT OR REPLACE INTO records VALUES (?,?,?)').run(record.kind, record.id, JSON.stringify(record));
        }
      }
    });
    this.repairKnownParishes();
    this.persistSnapshot();
  }

  clearConflictsForRecord(kind, id) {
    for (const row of this.conflictRows()) {
      const op = row.parsed?.operation;
      if (op?.kind === kind && op?.id === id) this.db.prepare('DELETE FROM conflicts WHERE id=?').run(row.id);
    }
  }

  acknowledge(op, result) {
    let conflict = false;
    this.transaction(() => {
      for (const record of result.rows) {
        const current = this.remote(record.kind, record.id);
        if (!current || timestamp(record.updated_at) >= timestamp(current.updated_at)) {
          this.db.prepare('INSERT OR REPLACE INTO records VALUES (?,?,?)').run(record.kind, record.id, JSON.stringify(record));
        }
      }

      const accepted = result.rows.find(record => record.id === op.id && record.kind === op.kind);
      if (result.conflict) {
        conflict = true;
        this.db.prepare('INSERT INTO conflicts(created_at,body) VALUES (?,?)')
          .run(new Date().toISOString(), JSON.stringify({ operation: op, result }));
        // Se retira de la cola para no repetir eternamente el mismo recibo
        // idempotente. La propuesta local continúa visible desde conflicts.
        this.db.prepare('DELETE FROM outbox WHERE op_id=?').run(op.op_id);
      } else {
        this.db.prepare('DELETE FROM outbox WHERE op_id=?').run(op.op_id);
        this.clearConflictsForRecord(op.kind, op.id);
        if (accepted) {
          this.db.prepare('UPDATE outbox SET base=? WHERE kind=? AND id=? AND seq>?')
            .run(accepted.updated_at, op.kind, op.id, op.seq);
        }
      }
    });
    this.repairKnownParishes();
    this.persistSnapshot();
    return { conflict };
  }

  listConflicts() {
    return this.conflictRows().map(row => {
      const body = row.parsed || {};
      const op = body.operation || {};
      const rows = body.result?.rows || [];
      const remote = rows.find(record => record.kind === op.kind && record.id === op.id) || rows[0] || null;
      return {
        id: row.id,
        createdAt: row.created_at,
        kind: op.kind,
        recordId: op.id,
        localPatch: op.patch || {},
        localDeleted: !!op.deleted,
        remote: remote?.data || null,
        remoteUpdatedAt: remote?.updated_at || null
      };
    });
  }

  resolveConflict(id, choice) {
    const row = this.db.prepare('SELECT body FROM conflicts WHERE id=?').get(Number(id));
    if (!row) throw Error('El conflicto ya no existe.');
    if (!['local', 'remote'].includes(choice)) throw Error('Resolución inválida.');
    this.backup('antes-de-resolver-conflicto');
    const body = JSON.parse(row.body);
    const op = body.operation || {};
    const rows = body.result?.rows || [];
    const remote = rows.find(record => record.kind === op.kind && record.id === op.id) || rows[0] || this.remote(op.kind, op.id);

    this.transaction(() => {
      if (choice === 'local') {
        const existing = this.db.prepare('SELECT * FROM outbox WHERE kind=? AND id=? ORDER BY seq LIMIT 1').get(op.kind, op.id);
        if (existing) {
          const existingPatch = JSON.parse(existing.patch);
          const mergedPatch = { ...(op.patch || {}), ...existingPatch };
          this.db.prepare('UPDATE outbox SET patch=?,base=?,created_at=? WHERE op_id=?')
            .run(JSON.stringify(mergedPatch), remote?.updated_at || null, new Date().toISOString(), existing.op_id);
        } else {
          this.db.prepare('INSERT INTO outbox(op_id,kind,id,patch,deleted,base,created_at) VALUES (?,?,?,?,?,?,?)')
            .run(randomUUID(), op.kind, op.id, JSON.stringify(op.patch || {}), op.deleted ? 1 : 0, remote?.updated_at || null, new Date().toISOString());
        }
      } else {
        // Elegir la versión remota descarta también ediciones posteriores que
        // todavía estuvieran pendientes para ese mismo registro.
        this.db.prepare('DELETE FROM outbox WHERE kind=? AND id=?').run(op.kind, op.id);
      }
      this.db.prepare('DELETE FROM conflicts WHERE id=?').run(Number(id));
    });

    const current = this.snapshot();
    this.persistSnapshot(current);
    return current;
  }

  backup(label = 'manual') {
    const folder = path.join(this.directory, 'sync-backups');
    fs.mkdirSync(folder, { recursive: true });
    const filename = path.join(folder, `${Date.now()}-${label}.json`);
    fs.writeFileSync(filename, JSON.stringify({
      data: this.snapshot(),
      records: this.db.prepare('SELECT body FROM records').all().map(row => JSON.parse(row.body)),
      pending: this.pending(),
      conflicts: this.db.prepare('SELECT * FROM conflicts').all()
    }, null, 2));
    if (label === 'antes-de-cambio') {
      const files = fs.readdirSync(folder).filter(name => name.endsWith('-antes-de-cambio.json')).sort().reverse();
      for (const old of files.slice(50)) {
        try { fs.rmSync(path.join(folder, old)); } catch {}
      }
    }
    return filename;
  }

  status() {
    const recovery = this.meta('last_recovery');
    return {
      initialized: !!this.meta('initialized'),
      pending: this.count(),
      conflicts: Number(this.db.prepare('SELECT count(*) AS n FROM conflicts').get().n || 0),
      recovery: recovery ? JSON.parse(recovery) : null,
      dataDirectory: this.directory
    };
  }

  close() {
    if (this.meta('initialized')) this.persistSnapshot();
    this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    this.db.close();
  }
}

module.exports = { Store, validateSnapshot, addressKey, mergeSnapshots, snapshotScore };
