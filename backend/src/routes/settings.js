// ─── System Settings Routes ───────────────────────────────────────────────────
const express = require('express');
const router  = express.Router();
const db      = require('../db/pool');
const { asyncHandler } = require('../middleware/errorHandler');

// GET /api/settings
router.get('/', asyncHandler(async (req, res) => {
  const result = await db.query('SELECT key, value, description FROM system_settings ORDER BY key');
  // Convert to object
  const settings = {};
  result.rows.forEach(r => { settings[r.key] = r.value; });
  res.json({ success: true, data: settings });
}));

// PUT /api/settings — Batch update settings
router.put('/', asyncHandler(async (req, res) => {
  const updates = req.body; // { key: value, ... }
  const client  = await db.getClient();

  try {
    await client.query('BEGIN');
    for (const [key, value] of Object.entries(updates)) {
      await client.query(`
        INSERT INTO system_settings (key, value)
        VALUES ($1, $2)
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
      `, [key, String(value)]);
    }
    await client.query('COMMIT');
    
    // Reload cron schedule if voucher_expire_cron was updated
    if (updates.voucher_expire_cron) {
      const { startExpireJob } = require('../jobs/expireVouchers');
      startExpireJob().catch(err => console.error('Failed to reload expire job:', err));
    }
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  res.json({ success: true, message: 'Pengaturan berhasil disimpan' });
}));

// POST /api/settings/test-radius — Test FreeRADIUS DB connection
router.post('/test-radius', asyncHandler(async (req, res) => {
  const start = Date.now();
  try {
    await db.query('SELECT COUNT(*) FROM radcheck');
    const ms = Date.now() - start;
    res.json({
      success: true,
      message: `Koneksi FreeRADIUS DB berhasil (${ms}ms)`,
      latency: ms,
    });
  } catch (err) {
    res.status(500).json({ success: false, message: `Koneksi gagal: ${err.message}` });
  }
}));

// POST /api/settings/test-mikrotik — Test Mikrotik API connection (basic TCP)
router.post('/test-mikrotik', asyncHandler(async (req, res) => {
  const { host, port = 8728 } = req.body;
  if (!host) return res.status(400).json({ success: false, message: 'Host diperlukan' });

  const net = require('net');
  const start = Date.now();

  const result = await new Promise((resolve) => {
    const socket = new net.Socket();
    socket.setTimeout(3000);
    socket.connect(parseInt(port), host, () => {
      socket.destroy();
      resolve({ ok: true, ms: Date.now() - start });
    });
    socket.on('error', (e) => resolve({ ok: false, error: e.message }));
    socket.on('timeout', () => { socket.destroy(); resolve({ ok: false, error: 'Timeout' }); });
  });

  if (result.ok) {
    res.json({ success: true, message: `Koneksi Mikrotik berhasil (${result.ms}ms)`, latency: result.ms });
  } else {
    res.status(502).json({ success: false, message: `Gagal: ${result.error}` });
  }
}));

// POST /api/settings/mikrotik/setup-isolir
router.post('/mikrotik/setup-isolir', asyncHandler(async (req, res) => {
  const { app_ip } = req.body;
  if (!app_ip) return res.status(400).json({ success: false, message: 'IP Aplikasi diperlukan' });
  
  const mikrotik = require('../services/mikrotikService');
  await mikrotik.setupIsolirRules(app_ip);
  
  res.json({ success: true, message: 'Aturan Isolir NAT berhasil dipasang di MikroTik' });
}));

// GET /api/settings/backup
router.get('/backup', asyncHandler(async (req, res) => {
  const tables = [
    'users', 'system_settings', 'packages', 'members', 'vouchers', 
    'routers', 'member_sessions', 'transactions', 'invoices', 'voucher_logs',
    'nas', 'radgroupcheck', 'radgroupreply', 'radcheck', 'radreply', 'radusergroup',
    'radacct', 'radpostauth'
  ];
  
  const backupData = {};
  const promises = tables.map(async (table) => {
    const result = await db.query(`SELECT * FROM "${table}"`);
    backupData[table] = result.rows;
  });
  
  await Promise.all(promises);
  
  res.json({
    app: 'RadiusBill',
    version: '1.0.0',
    timestamp: new Date().toISOString(),
    tables: backupData
  });
}));

// POST /api/settings/restore
router.post('/restore', asyncHandler(async (req, res) => {
  const { tables } = req.body;
  if (!tables) {
    return res.status(400).json({ success: false, message: 'Data backup tidak ditemukan' });
  }

  const client = await db.getClient();
  try {
    await client.query('BEGIN');
    
    // Clear in child-to-parent order to avoid foreign key violations
    const deleteOrder = [
      'member_sessions', 'vouchers', 'members', 'routers', 'packages',
      'transactions', 'invoices', 'voucher_logs', 'system_settings', 'users',
      'radusergroup', 'radcheck', 'radreply', 'radgroupcheck', 'radgroupreply', 'nas',
      'radacct', 'radpostauth'
    ];
    
    for (const table of deleteOrder) {
      const tableCheck = await client.query(`
        SELECT EXISTS (
          SELECT FROM information_schema.tables 
          WHERE table_name = $1
        )
      `, [table]);
      if (tableCheck.rows[0].exists) {
        await client.query(`DELETE FROM "${table}"`);
      }
    }
    
    // Insert in parent-to-child order
    const insertOrder = [
      'users', 'system_settings', 'packages', 'members', 'vouchers', 'routers',
      'member_sessions', 'transactions', 'invoices', 'voucher_logs',
      'nas', 'radgroupcheck', 'radgroupreply', 'radcheck', 'radreply', 'radusergroup',
      'radacct', 'radpostauth'
    ];
    
    for (const table of insertOrder) {
      const rows = tables[table];
      if (!rows || rows.length === 0) continue;
      
      const tableCheck = await client.query(`
        SELECT EXISTS (
          SELECT FROM information_schema.tables 
          WHERE table_name = $1
        )
      `, [table]);
      if (!tableCheck.rows[0].exists) continue;

      // Construct dynamic insert
      const columns = Object.keys(rows[0]);
      const columnNames = columns.map(c => `"${c}"`).join(', ');
      
      for (const row of rows) {
        const values = columns.map(col => row[col]);
        const placeholders = columns.map((_, idx) => `$${idx + 1}`).join(', ');
        
        await client.query(`
          INSERT INTO "${table}" (${columnNames})
          VALUES (${placeholders})
        `, values);
      }
    }
    
    await client.query('COMMIT');
    
    // Clear cache
    const { cacheDelPattern } = require('../services/cacheService');
    await cacheDelPattern('*');
    
    res.json({ success: true, message: 'Database berhasil dipulihkan dari backup' });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[RESTORE ERROR]', err);
    res.status(500).json({ success: false, message: `Gagal memulihkan database: ${err.message}` });
  } finally {
    client.release();
  }
}));

// POST /api/settings/restore-sql — Restore PostgreSQL dari file .sql.gz / .gz
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const readline = require('readline');
const { spawn } = require('child_process');

const MAX_SQL_UPLOAD_BYTES = 100 * 1024 * 1024; // 100 MB (terkompresi)
const MAX_SQL_EXPANDED_BYTES = 500 * 1024 * 1024; // 500 MB (setelah ekstrak)
const SQL_RESTORE_TIMEOUT_MS = 5 * 60 * 1000; // 5 menit
let isSqlRestoreRunning = false;

function receiveRawUpload(req, destPath, maxBytes) {
  return new Promise((resolve, reject) => {
    let totalBytes = 0;
    let settled = false;
    const out = fs.createWriteStream(destPath, { mode: 0o600 });

    const fail = (err) => {
      if (settled) return;
      settled = true;
      req.unpipe(out);
      out.destroy();
      reject(err);
    };

    req.on('data', (chunk) => {
      totalBytes += chunk.length;
      if (totalBytes > maxBytes) {
        const err = new Error('Ukuran file melebihi batas maksimal 100 MB');
        err.statusCode = 413;
        fail(err);
        req.resume();
      }
    });

    req.on('aborted', () => {
      const err = new Error('Proses upload dibatalkan sebelum selesai');
      err.statusCode = 400;
      fail(err);
    });
    req.on('error', fail);
    out.on('error', fail);
    out.on('finish', () => {
      if (settled) return;
      settled = true;
      resolve(totalBytes);
    });

    req.pipe(out);
  });
}

function checkGzipMagic(filePath) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const header = Buffer.alloc(2);
    const bytesRead = fs.readSync(fd, header, 0, 2, 0);
    return bytesRead === 2 && header[0] === 0x1f && header[1] === 0x8b;
  } finally {
    fs.closeSync(fd);
  }
}

function decompressGzip(srcPath, destPath, maxExpandedBytes) {
  return new Promise((resolve, reject) => {
    let expandedBytes = 0;
    let settled = false;
    const src = fs.createReadStream(srcPath);
    const gunzip = zlib.createGunzip();
    const out = fs.createWriteStream(destPath, { mode: 0o600 });

    const fail = (err) => {
      if (settled) return;
      settled = true;
      src.destroy();
      gunzip.destroy();
      out.destroy();
      reject(err);
    };

    gunzip.on('data', (chunk) => {
      expandedBytes += chunk.length;
      if (expandedBytes > maxExpandedBytes) {
        const err = new Error('Ukuran file SQL hasil ekstrak melebihi batas maksimal 500 MB');
        err.statusCode = 413;
        fail(err);
      }
    });

    src.on('error', fail);
    gunzip.on('error', () => {
      const err = new Error('File gzip rusak atau tidak dapat diekstrak');
      err.statusCode = 400;
      fail(err);
    });
    out.on('error', fail);
    out.on('finish', () => {
      if (settled) return;
      settled = true;
      resolve(expandedBytes);
    });

    src.pipe(gunzip).pipe(out);
  });
}

async function validateSqlDump(sqlPath) {
  const allowedMetaRe = /^\\(restrict|unrestrict)\s+[A-Za-z0-9]+$/;
  const forbiddenSqlRe = /^(DROP\s+DATABASE|CREATE\s+DATABASE|ALTER\s+SYSTEM)\b/i;
  const copyStartRe = /^COPY\s+.+\s+FROM\s+stdin;/i;
  const validStartRe = /^(--\s*PostgreSQL database dump|(SET|CREATE|INSERT|COPY|ALTER|DROP|SELECT|GRANT|COMMENT)\b|\\restrict\s)/i;

  let inCopyData = false;
  let sawValidSql = false;
  let lineNo = 0;

  const rl = readline.createInterface({
    input: fs.createReadStream(sqlPath, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });

  try {
    for await (const line of rl) {
      lineNo += 1;
      if (inCopyData) {
        if (line === '\\.') inCopyData = false;
        continue;
      }

      const trimmed = line.trim();
      if (!trimmed) continue;

      if (trimmed.startsWith('\\')) {
        if (!allowedMetaRe.test(trimmed)) {
          const err = new Error(`Perintah psql tidak diizinkan pada baris ${lineNo}`);
          err.statusCode = 400;
          throw err;
        }
        sawValidSql = true;
        continue;
      }

      if (forbiddenSqlRe.test(trimmed)) {
        const err = new Error(`Perintah SQL berbahaya/tidak didukung pada baris ${lineNo}`);
        err.statusCode = 400;
        throw err;
      }

      if (copyStartRe.test(trimmed)) {
        inCopyData = true;
        sawValidSql = true;
        continue;
      }

      if (!sawValidSql && validStartRe.test(trimmed)) {
        sawValidSql = true;
      }
    }
  } finally {
    rl.close();
  }

  if (inCopyData) {
    const err = new Error('File dump SQL tidak lengkap (blok COPY tidak tertutup)');
    err.statusCode = 400;
    throw err;
  }

  if (!sawValidSql) {
    const err = new Error('Isi file tidak dikenali sebagai dump SQL PostgreSQL yang valid');
    err.statusCode = 400;
    throw err;
  }
}

function runPsqlRestore({ dbHost, dbPort, dbName, dbUser, dbPassword, sqlPath }) {
  return new Promise((resolve, reject) => {
    const isLocalHost = !dbHost || dbHost === 'localhost' || dbHost === '127.0.0.1';
    const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;

    // Pada server lokal sebagai root, jalankan psql via user postgres agar
    // CREATE EXTENSION, COMMENT ON EXTENSION, dan OWNER TO berjalan bersih.
    const child = (isRoot && isLocalHost)
      ? spawn('su', ['-', 'postgres', '-c', `psql -v ON_ERROR_STOP=1 -1 -d ${dbName}`], {
          stdio: ['pipe', 'pipe', 'pipe'],
        })
      : spawn('psql', ['-h', dbHost, '-p', String(dbPort), '-U', dbUser, '-d', dbName, '-v', 'ON_ERROR_STOP=1', '-1'], {
          env: { ...process.env, PGPASSWORD: dbPassword || '' },
          stdio: ['pipe', 'pipe', 'pipe'],
        });

    let stderrBuf = '';
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
    }, SQL_RESTORE_TIMEOUT_MS);

    child.stderr.on('data', (chunk) => {
      stderrBuf += chunk.toString('utf8');
      if (stderrBuf.length > 4000) {
        stderrBuf = stderrBuf.slice(-4000);
      }
    });
    // Hindari crash EPIPE jika psql berhenti lebih awal karena error SQL
    child.stdin.on('error', () => {});
    child.stdout.resume();

    const prelude = [
      'DROP SCHEMA IF EXISTS public CASCADE;',
      'CREATE SCHEMA public;',
      `GRANT ALL ON SCHEMA public TO "${dbUser}";`,
      '',
    ].join('\n');

    const sqlStream = fs.createReadStream(sqlPath);
    sqlStream.on('error', (err) => {
      clearTimeout(timer);
      child.kill('SIGTERM');
      reject(err);
    });

    child.stdin.write(prelude, 'utf8', (writeErr) => {
      if (writeErr) {
        sqlStream.destroy();
        return;
      }
      sqlStream.pipe(child.stdin);
    });

    child.on('error', (err) => {
      clearTimeout(timer);
      sqlStream.destroy();
      reject(err);
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      sqlStream.destroy();
      if (timedOut) {
        return reject(new Error('Proses restore melebihi batas waktu 5 menit dan dibatalkan'));
      }
      if (code !== 0) {
        const detail = stderrBuf.trim().split('\n').slice(-5).join(' | ');
        return reject(new Error(detail || `psql keluar dengan kode ${code}`));
      }
      resolve();
    });
  });
}

router.post('/restore-sql', asyncHandler(async (req, res) => {
  if (isSqlRestoreRunning) {
    return res.status(409).json({
      success: false,
      message: 'Proses restore SQL lain sedang berjalan. Tunggu hingga selesai.',
    });
  }

  const dbHost = process.env.DB_HOST || 'localhost';
  const dbPort = parseInt(process.env.DB_PORT || '5432', 10);
  const dbName = process.env.DB_NAME || 'radius';
  const dbUser = process.env.DB_USER || 'radius';
  const dbPassword = process.env.DB_PASSWORD || 'radpass';

  if (!/^[a-zA-Z0-9_]+$/.test(dbName) || !/^[a-zA-Z0-9_]+$/.test(dbUser)) {
    return res.status(500).json({
      success: false,
      message: 'Konfigurasi DB_NAME atau DB_USER tidak valid.',
    });
  }

  isSqlRestoreRunning = true;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'radiusbill-restore-'));
  const uploadPath = path.join(tmpDir, 'backup.sql.gz');
  const sqlPath = path.join(tmpDir, 'backup.sql');

  try {
    const uploadedBytes = await receiveRawUpload(req, uploadPath, MAX_SQL_UPLOAD_BYTES);
    if (uploadedBytes === 0) {
      return res.status(400).json({ success: false, message: 'File backup kosong.' });
    }

    if (!checkGzipMagic(uploadPath)) {
      return res.status(400).json({
        success: false,
        message: 'Format file tidak valid. Unggah file .sql.gz atau .gz hasil pg_dump.',
      });
    }

    const expandedBytes = await decompressGzip(uploadPath, sqlPath, MAX_SQL_EXPANDED_BYTES);
    if (expandedBytes === 0) {
      return res.status(400).json({ success: false, message: 'Isi file gzip kosong.' });
    }

    await validateSqlDump(sqlPath);
    await runPsqlRestore({ dbHost, dbPort, dbName, dbUser, dbPassword, sqlPath });

    // Bersihkan cache Redis setelah restore berhasil
    const { cacheDelPattern } = require('../services/cacheService');
    await cacheDelPattern('*');

    return res.json({
      success: true,
      message: 'Database berhasil dipulihkan dari file .sql.gz',
    });
  } catch (err) {
    console.error('[RESTORE SQL ERROR]', err);
    const status = err.statusCode || 500;
    return res.status(status).json({
      success: false,
      message: `Gagal memulihkan database: ${err.message}`,
    });
  } finally {
    isSqlRestoreRunning = false;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}));

// GET /api/settings/dump-sql — Unduh full PostgreSQL dump (.sql.gz)
router.get('/dump-sql', asyncHandler(async (req, res) => {
  if (isSqlRestoreRunning) {
    return res.status(409).json({
      success: false,
      message: 'Proses restore SQL sedang berjalan. Tunggu hingga selesai sebelum membuat dump.',
    });
  }

  const dbHost = process.env.DB_HOST || 'localhost';
  const dbPort = parseInt(process.env.DB_PORT || '5432', 10);
  const dbName = process.env.DB_NAME || 'radius';
  const dbUser = process.env.DB_USER || 'radius';
  const dbPassword = process.env.DB_PASSWORD || 'radpass';

  if (!/^[a-zA-Z0-9_]+$/.test(dbName) || !/^[a-zA-Z0-9_]+$/.test(dbUser)) {
    return res.status(500).json({
      success: false,
      message: 'Konfigurasi DB_NAME atau DB_USER tidak valid.',
    });
  }

  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const timestamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
  const filename = `${dbName}_${timestamp}.sql.gz`;

  const isLocalHost = !dbHost || dbHost === 'localhost' || dbHost === '127.0.0.1';
  const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;

  const child = (isRoot && isLocalHost)
    ? spawn('su', ['-', 'postgres', '-c', `pg_dump '${dbName}'`], {
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    : spawn('pg_dump', ['-h', dbHost, '-p', String(dbPort), '-U', dbUser, '-d', dbName], {
        env: { ...process.env, PGPASSWORD: dbPassword },
        stdio: ['ignore', 'pipe', 'pipe'],
      });

  const gzip = zlib.createGzip({ level: 9 });
  let stderrBuf = '';
  let headersSent = false;
  let finished = false;

  const sendHeadersIfNeeded = () => {
    if (headersSent || res.headersSent) return;
    headersSent = true;
    res.setHeader('Content-Type', 'application/gzip');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Cache-Control', 'no-store');
  };

  const cleanup = () => {
    clearTimeout(timer);
    if (!child.killed && child.exitCode === null) {
      child.kill('SIGTERM');
    }
  };

  const timer = setTimeout(() => {
    if (finished) return;
    finished = true;
    cleanup();
    gzip.destroy();
    if (!res.headersSent) {
      res.status(504).json({ success: false, message: 'Proses dump melebihi batas waktu 5 menit.' });
    } else {
      res.destroy(new Error('Dump timeout'));
    }
  }, SQL_RESTORE_TIMEOUT_MS);

  res.on('close', () => {
    if (!finished) {
      finished = true;
      cleanup();
      gzip.destroy();
    }
  });

  child.stderr.on('data', (chunk) => {
    stderrBuf += chunk.toString('utf8');
    if (stderrBuf.length > 4000) stderrBuf = stderrBuf.slice(-4000);
  });

  child.on('error', (err) => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    gzip.destroy();
    console.error('[DUMP SQL ERROR]', err);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: `Gagal menjalankan pg_dump: ${err.message}` });
    } else {
      res.destroy(err);
    }
  });

  gzip.on('data', (chunk) => {
    if (finished) return;
    sendHeadersIfNeeded();
    if (!res.write(chunk)) {
      gzip.pause();
      res.once('drain', () => gzip.resume());
    }
  });

  gzip.on('error', (err) => {
    if (finished) return;
    finished = true;
    cleanup();
    console.error('[DUMP GZIP ERROR]', err);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: `Gagal mengompresi dump SQL: ${err.message}` });
    } else {
      res.destroy(err);
    }
  });

  let gzipEnded = false;
  let exitCode = null;
  const finalize = () => {
    if (finished || !gzipEnded || exitCode === null) return;
    finished = true;
    clearTimeout(timer);
    if (exitCode !== 0) {
      const detail = stderrBuf.trim().split('\n').slice(-5).join(' | ');
      console.error('[DUMP SQL ERROR]', detail || `pg_dump exited with code ${exitCode}`);
      if (!res.headersSent) {
        res.status(500).json({
          success: false,
          message: `Gagal membuat dump database: ${detail || `pg_dump keluar dengan kode ${exitCode}`}`,
        });
      } else {
        res.destroy(new Error(detail || 'pg_dump gagal'));
      }
      return;
    }
    sendHeadersIfNeeded();
    res.end();
  };

  gzip.on('end', () => {
    gzipEnded = true;
    finalize();
  });

  child.on('close', (code) => {
    exitCode = code;
    finalize();
  });

  child.stdout.pipe(gzip);
}));

// POST /api/settings/prune
router.post('/prune', asyncHandler(async (req, res) => {
  const client = await db.getClient();
  try {
    await client.query('BEGIN');
    
    // 1. Delete radpostauth older than 7 days
    const postauthRes = await client.query(`
      DELETE FROM radpostauth
      WHERE authdate < NOW() - INTERVAL '7 days'
    `);
    
    // 2. Delete radacct older than 30 days (only closed sessions)
    const acctRes = await client.query(`
      DELETE FROM radacct
      WHERE acctstoptime IS NOT NULL 
        AND acctstarttime < NOW() - INTERVAL '30 days'
    `);
    
    // 3. Delete radius_logs older than 14 days
    const radiusLogsRes = await client.query(`
      DELETE FROM radius_logs
      WHERE created_at < NOW() - INTERVAL '14 days'
    `);
    
    // 4. Delete voucher_logs older than 90 days
    const voucherLogsRes = await client.query(`
      DELETE FROM voucher_logs
      WHERE created_at < NOW() - INTERVAL '90 days'
    `);
    
    await client.query('COMMIT');
    
    // Clear cache
    const { cacheDelPattern } = require('../services/cacheService');
    await cacheDelPattern('*');
    
    res.json({
      success: true,
      message: `Database berhasil dibersihkan! Terhapus: ${postauthRes.rowCount} log auth, ${acctRes.rowCount} riwayat sesi, ${radiusLogsRes.rowCount} log sistem, dan ${voucherLogsRes.rowCount} log voucher.`
    });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[PRUNE ERROR]', err);
    res.status(500).json({ success: false, message: `Gagal membersihkan database: ${err.message}` });
  } finally {
    client.release();
  }
}));

module.exports = router;
