'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const DATA_FILES = [
  'directory.sqlite',
  'directory.sqlite-wal',
  'directory.sqlite-shm',
  'directory-current.json',
  'before-sqlite-migration.json',
  'cloud-session-v2.json',
  'cloud-session.json',
  'printer-settings.json',
  'update-source.json'
];
const DATA_DIRECTORIES = ['sync-backups', 'Partitions'];

function snapshotScore(data) {
  const snapshot = data?.data && Array.isArray(data.data.parishes) ? data.data : data;
  return (snapshot?.parishes?.length || 0) * 10 + (snapshot?.addresses?.length || 0);
}

function jsonScore(file) {
  try { return snapshotScore(JSON.parse(fs.readFileSync(file, 'utf8'))); }
  catch { return 0; }
}

function sqliteScore(directory) {
  const filename = path.join(directory, 'directory.sqlite');
  if (!fs.existsSync(filename)) return 0;
  let db;
  try {
    db = new DatabaseSync(filename, { readOnly: true });
    const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(row => row.name));
    if (!tables.has('records') && !tables.has('outbox')) return 1;
    let score = 0;
    if (tables.has('records')) score += Number(db.prepare('SELECT count(*) AS n FROM records').get().n || 0) * 5;
    if (tables.has('outbox')) score += Number(db.prepare('SELECT count(*) AS n FROM outbox').get().n || 0) * 5;
    return score;
  } catch { return 1; }
  finally { try { db?.close(); } catch {} }
}

function directoryScore(directory) {
  if (!directory || !fs.existsSync(directory)) return 0;
  let score = sqliteScore(directory);
  score = Math.max(score, jsonScore(path.join(directory, 'directory-current.json')));
  score = Math.max(score, jsonScore(path.join(directory, 'before-sqlite-migration.json')));
  try {
    const backupDir = path.join(directory, 'sync-backups');
    for (const name of fs.readdirSync(backupDir).filter(name => name.endsWith('.json')).sort().reverse().slice(0, 30)) {
      score = Math.max(score, jsonScore(path.join(backupDir, name)));
    }
  } catch {}
  try {
    const partition = path.join(directory, 'Partitions', 'directorio-parroquial');
    if (fs.existsSync(partition) && fs.statSync(partition).isDirectory()) score = Math.max(score, 2);
  } catch {}
  return score;
}

function copyItem(source, target) {
  if (!fs.existsSync(source)) return;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.cpSync(source, target, { recursive: true, force: true });
}

function recoverLegacyDirectory(canonical, appData) {
  fs.mkdirSync(canonical, { recursive: true });
  const candidateNames = [
    'Directorio Parroquial',
    'directorio-parroquial',
    'Directorio de Domicilios',
    'DirectorioDomicilios',
    'sistema-domicilios-parroquiales',
    'sistema_domicilios_parroquiales'
  ];
  const canonicalResolved = path.resolve(canonical).toLowerCase();
  const candidates = candidateNames
    .map(name => path.join(appData, name))
    .filter(directory => path.resolve(directory).toLowerCase() !== canonicalResolved)
    .map(directory => ({ directory, score: directoryScore(directory) }))
    .filter(candidate => candidate.score > 0)
    .sort((a, b) => b.score - a.score);

  const currentScore = directoryScore(canonical);
  const best = candidates[0];
  if (!best) return { recovered: false, currentScore, candidates };

  // Recupera también cuando la carpeta actual solo contiene unos cuantos
  // registros creados después del reinicio, pero la carpeta anterior conserva
  // el directorio completo.
  const shouldRecover = currentScore === 0 || (currentScore < 50 && best.score >= currentScore + 100);
  if (!shouldRecover) return { recovered: false, currentScore, best };

  const backupRoot = path.join(appData, `DirectorioParroquial-recuperacion-${Date.now()}`);
  fs.mkdirSync(backupRoot, { recursive: true });
  for (const name of [...DATA_FILES, ...DATA_DIRECTORIES]) {
    const existing = path.join(canonical, name);
    if (fs.existsSync(existing)) copyItem(existing, path.join(backupRoot, name));
  }
  for (const name of [...DATA_FILES, ...DATA_DIRECTORIES]) {
    copyItem(path.join(best.directory, name), path.join(canonical, name));
  }
  fs.writeFileSync(path.join(canonical, 'legacy-recovery.json'), JSON.stringify({
    recoveredAt: new Date().toISOString(),
    source: best.directory,
    sourceScore: best.score,
    previousScore: currentScore,
    backup: backupRoot
  }, null, 2));
  return { recovered: true, source: best.directory, backup: backupRoot, currentScore, sourceScore: best.score };
}

module.exports = { recoverLegacyDirectory, directoryScore, jsonScore, sqliteScore };
