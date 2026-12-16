// ─── Vouchers Routes ─────────────────────────────────────────────────────────
// Handles ACTIVE vouchers (Unused/Active) from `vouchers` table
// Expired vouchers are in `voucher_logs` table — see voucherLogs.js
// ─────────────────────────────────────────────────────────────────────────────
const express = require('express');
const router  = express.Router();
const Joi     = require('joi');
const db      = require('../db/pool');
const { cacheAside, cacheDel, cacheDelPattern, TTL } = require('../services/cacheService');
const radius  = require('../services/radiusService');
const { runExpireVouchers } = require('../jobs/expireVouchers');
const { asyncHandler, createError } = require('../middleware/errorHandler');

// Util: generate random code characters (no ambiguous chars)
const CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function randomCode(length) {
  let result = '';
  for (let i = 0; i < length; i++) result += CHARS[Math.floor(Math.random() * CHARS.length)];
  return result;
}

// ── GET /api/vouchers — List active vouchers ──────────────────────────────────
router.get('/', asyncHandler(async (req, res) => {
  const { status, page = 1, limit = 50, q: search } = req.query;
  const offset = (parseInt(page) - 1) * parseInt(limit);

  const conditions = [];
  const params     = [];

  if (status && status !== 'All') {
    conditions.push(`v.status = $${params.length + 1}`);
    params.push(status);
  }
  if (search) {
    conditions.push(`(v.code ILIKE $${params.length + 1} OR v.package_name ILIKE $${params.length + 1} OR v.mac_address ILIKE $${params.length + 1})`);
    params.push(`%${search}%`);
  }
  if (req.user && req.user.role === 'reseller') {
    conditions.push(`v.created_by = $${params.length + 1}`);
    params.push(req.user.username);
  }

  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

  const [dataRes, countRes] = await Promise.all([
    db.query(`
      SELECT v.*, p.speed_upload, p.speed_download, p.duration, p.validity,
             (SELECT acctstarttime FROM radacct WHERE username = v.code AND acctstoptime IS NULL ORDER BY acctstarttime DESC LIMIT 1) as session_start,
             (SELECT acctsessiontime FROM radacct WHERE username = v.code AND acctstoptime IS NULL ORDER BY acctstarttime DESC LIMIT 1) as current_session_time
      FROM vouchers v
      LEFT JOIN packages p ON p.id = v.package_id
      ${where}
      ORDER BY v.created_at DESC
      LIMIT $${params.length + 1} OFFSET $${params.length + 2}
    `, [...params, parseInt(limit), offset]),
    db.query(`SELECT COUNT(*) FROM vouchers v ${where}`, params),
  ]);

  res.json({
    success: true,
    data: dataRes.rows,
    pagination: {
      page: parseInt(page),
      limit: parseInt(limit),
      total: parseInt(countRes.rows[0].count),
      pages: Math.ceil(parseInt(countRes.rows[0].count) / parseInt(limit)),
    },
  });
}));

// ── GET /api/vouchers/stats ───────────────────────────────────────────────────
router.get('/stats', asyncHandler(async (req, res) => {
  const data = await cacheAside('vouchers:stats', async () => {
    const res = await db.query(`
      SELECT
        COUNT(*) FILTER (WHERE status = 'Active')  AS active_count,
        COUNT(*) FILTER (WHERE status = 'Unused')  AS unused_count,
        (SELECT COUNT(*) FROM voucher_logs ${req.user.role === 'reseller' ? `WHERE created_by = '${req.user.username}'` : ''}) AS expired_count
      FROM vouchers
      ${req.user.role === 'reseller' ? `WHERE created_by = '${req.user.username}'` : ''}
    `);
    return res.rows[0];
  }, TTL.STATS);
  res.json({ success: true, data });
}));

// ── GET /api/vouchers/sessions/:code ──────────────────────────────────────────
router.get('/sessions/:code', asyncHandler(async (req, res) => {
  const { code } = req.params;
  const result = await db.query(`
    SELECT 
      radacctid,
      acctstarttime AS started_at,
      acctstoptime AS ended_at,
      acctsessiontime AS duration_secs,
      (acctinputoctets + acctoutputoctets) AS used_bytes,
      framedipaddress::text AS ip_address,
      callingstationid AS mac_address
    FROM radacct
    WHERE username = $1
    ORDER BY acctstarttime DESC
    LIMIT 100
  `, [code]);
  res.json({ success: true, data: result.rows });
}));

// ── GET /api/vouchers/:id ─────────────────────────────────────────────────────
router.get('/:id', asyncHandler(async (req, res) => {
  const result = await db.query(`
    SELECT v.*, p.speed_upload, p.speed_download, p.duration, p.validity
    FROM vouchers v
    LEFT JOIN packages p ON p.id = v.package_id
    WHERE v.id = $1
  `, [req.params.id]);
  if (!result.rows[0]) throw createError(404, 'Voucher tidak ditemukan');
  res.json({ success: true, data: result.rows[0] });
}));

// Util: parse Mikrotik/legacy duration or validity string into seconds (0 = unlimited)
function parseTimeToSeconds(str) {
  if (!str || str.toLowerCase() === 'unlimited') return 0;

  let totalSeconds = 0;
  const regex = /(\d+)\s*([wdhms])(?!\w)/gi;
  let match;
  let matchedMikrotik = false;

  while ((match = regex.exec(str)) !== null) {
    matchedMikrotik = true;
    const val = parseInt(match[1], 10);
    const unit = match[2].toLowerCase();
    if (unit === 'w') totalSeconds += val * 7 * 86400;
    else if (unit === 'd') totalSeconds += val * 86400;
    else if (unit === 'h') totalSeconds += val * 3600;
    else if (unit === 'm') totalSeconds += val * 60;
    else if (unit === 's') totalSeconds += val;
  }

  if (matchedMikrotik) return totalSeconds;

  const oldMatch = str.match(/(\d+)\s*(Hari|Jam|Menit|Minggu|Bulan)/i);
  if (!oldMatch) return 0;
  const [, num, oldUnit] = oldMatch;
  const n = parseInt(num, 10);
  if (/menit/i.test(oldUnit))  return n * 60;
  if (/jam/i.test(oldUnit))    return n * 3600;
  if (/minggu/i.test(oldUnit)) return n * 7 * 86400;
  if (/bulan/i.test(oldUnit))  return n * 30 * 86400;
  return n * 86400; // Hari
}

// Util: sync one or more vouchers to FreeRADIUS with single retry
async function syncVouchersToRadius(pkg, vouchers) {
  const groupName    = radius.buildGroupName(pkg);
  const rateLimit    = radius.buildRateLimit(pkg);
  const quotaSecs    = parseTimeToSeconds(pkg.duration);
  const validitySecs = parseTimeToSeconds(pkg.validity);

  for (const v of vouchers) {
    const replyAttrs = {};
    const checkAttrs = {};

    if (rateLimit) replyAttrs['Mikrotik-Rate-Limit'] = rateLimit;
    if (validitySecs > 0) checkAttrs['Expire-After'] = validitySecs;
    if (quotaSecs > 0) checkAttrs['Max-All-Session'] = quotaSecs;

    try {
      await radius.syncUserToRadius(v.code, v.password, groupName, replyAttrs, checkAttrs);
    } catch (syncErr) {
      console.warn(`[VoucherSync] syncUserToRadius failed for ${v.code}, retrying once:`, syncErr.message);
      try {
        await radius.syncUserToRadius(v.code, v.password, groupName, replyAttrs, checkAttrs);
      } catch (retryErr) {
        console.error(`[VoucherSync] Retry also failed for ${v.code}:`, retryErr.message);
      }
    }
  }
}

// Util: deduct reseller balance inside an open DB transaction
async function deductResellerBalance(client, user, pkg, quantity) {
  if (!user || user.role !== 'reseller') return;
  const unitCost = pkg.cost_price > 0 ? pkg.cost_price : pkg.price;
  const totalCost = unitCost * quantity;
  const userRes = await client.query('SELECT balance FROM users WHERE id = $1', [user.id]);
  if (!userRes.rows[0]) throw createError(404, 'User tidak valid');
  const balance = Number(userRes.rows[0].balance);
  if (balance < totalCost) {
    throw createError(400, `Saldo tidak cukup. Total: Rp ${totalCost.toLocaleString('id-ID')}, Saldo Anda: Rp ${balance.toLocaleString('id-ID')}`);
  }
  await client.query('UPDATE users SET balance = balance - $1 WHERE id = $2', [totalCost, user.id]);
}

// ── POST /api/vouchers — Create single manual voucher ─────────────────────────
router.post('/', asyncHandler(async (req, res) => {
  const schema = Joi.object({
    package_id:  Joi.number().integer().required(),
    code:        Joi.string().trim().min(2).max(64).required(),
    password:    Joi.string().trim().allow('', null).max(64).optional(),
    mac_binding: Joi.boolean().default(true),
    mac_address: Joi.string().trim().allow('', null).max(32).optional(),
  });

  const { error, value } = schema.validate(req.body);
  if (error) throw error;

  const pkgRes = await db.query('SELECT * FROM packages WHERE id = $1 AND is_active = TRUE', [value.package_id]);
  if (!pkgRes.rows[0]) throw createError(404, 'Paket tidak ditemukan');
  const pkg = pkgRes.rows[0];

  const code = value.code.trim();
  const password = value.password && value.password.trim() ? value.password.trim() : code;
  const macAddress = value.mac_address && value.mac_address.trim() ? value.mac_address.trim() : null;
  const quotaSecs = parseTimeToSeconds(pkg.duration);

  const client = await db.getClient();
  let created;

  try {
    await client.query('BEGIN');

    const existCheck = await client.query(
      'SELECT 1 FROM vouchers WHERE code = $1 UNION ALL SELECT 1 FROM voucher_logs WHERE code = $1 LIMIT 1',
      [code]
    );
    if (existCheck.rows.length > 0) {
      throw createError(409, `Kode voucher "${code}" sudah ada di sistem`);
    }

    await deductResellerBalance(client, req.user, pkg, 1);

    const vRes = await client.query(`
      INSERT INTO vouchers (code, password, package_id, package_name, price, status, mac_binding, mac_address, expires_at, quota_seconds, created_by)
      VALUES ($1, $2, $3, $4, $5, 'Unused', $6, $7, NULL, $8, $9)
      RETURNING *
    `, [code, password, pkg.id, pkg.name, pkg.price, value.mac_binding, macAddress, quotaSecs, req.user ? req.user.username : 'admin']);

    created = vRes.rows[0];
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  await syncVouchersToRadius(pkg, [created]);
  await cacheDelPattern('vouchers:*');
  await cacheDelPattern('stats:*');

  res.status(201).json({
    success: true,
    data: [created],
    message: `Voucher "${created.code}" berhasil dibuat`,
  });
}));

// ── POST /api/vouchers/generate — Generate batch vouchers ────────────────────
router.post('/generate', asyncHandler(async (req, res) => {
  const schema = Joi.object({
    package_id:   Joi.number().integer().required(),
    quantity:     Joi.number().integer().min(1).max(500).required(),
    prefix:       Joi.string().max(10).default('RW-'),
    code_length:  Joi.number().integer().min(4).max(12).default(6),
    format:       Joi.string().valid('same', 'up').default('same'),
    mac_binding:  Joi.boolean().default(false),
  });

  const { error, value } = schema.validate(req.body);
  if (error) throw error;

  // Get package
  const pkgRes = await db.query('SELECT * FROM packages WHERE id = $1 AND is_active = TRUE', [value.package_id]);
  if (!pkgRes.rows[0]) throw createError(404, 'Paket tidak ditemukan');
  const pkg = pkgRes.rows[0];

  const client = await db.getClient();
  const generated = [];

  try {
    await client.query('BEGIN');

    await deductResellerBalance(client, req.user, pkg, value.quantity);

    const quotaSecs = parseTimeToSeconds(pkg.duration);

    // Track codes generated within this batch to avoid intra-batch duplicates
    const usedCodesInBatch = new Set();
    let dbCollisions = 0;

    for (let i = 0; i < value.quantity; i++) {
      // Retry sampai dapat kode yang benar-benar unik
      let code;
      let attempts = 0;
      do {
        if (attempts++ > 100) {
          throw createError(500, 'Gagal generate kode unik setelah 100 percobaan. Coba perbesar code_length.');
        }
        code = value.prefix + randomCode(value.code_length);
      } while (usedCodesInBatch.has(code));

      // Cek ke DB — apakah kode sudah ada di vouchers aktif atau riwayat (voucher_logs)
      const existCheck = await client.query(
        'SELECT 1 FROM vouchers WHERE code = $1 UNION ALL SELECT 1 FROM voucher_logs WHERE code = $1 LIMIT 1',
        [code]
      );
      if (existCheck.rows.length > 0) {
        dbCollisions++;
        if (dbCollisions > 100) {
          throw createError(400, 'Kombinasi kode voucher sudah penuh atau sering bertabrakan. Harap perbesar panjang karakter kode voucher (code_length).');
        }
        // Kode sudah ada di DB — ulangi slot ini
        i--;
        continue;
      }

      usedCodesInBatch.add(code);
      const password = value.format === 'same' ? code : randomCode(6);
      const expiresAt = null;

      const vRes = await client.query(`
        INSERT INTO vouchers (code, password, package_id, package_name, price, status, mac_binding, expires_at, quota_seconds, created_by)
        VALUES ($1, $2, $3, $4, $5, 'Unused', $6, $7, $8, $9)
        RETURNING *
      `, [code, password, pkg.id, pkg.name, pkg.price, value.mac_binding, expiresAt, quotaSecs, req.user ? req.user.username : 'admin']);

      generated.push(vRes.rows[0]);
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  // Sync all generated vouchers to FreeRADIUS radcheck
  await syncVouchersToRadius(pkg, generated);

  await cacheDelPattern('vouchers:*');
  await cacheDelPattern('stats:*');

  res.status(201).json({
    success: true,
    data: generated,
    message: `${generated.length} voucher berhasil digenerate`,
  });
}));

function formatRadiusExpiration(dateStr) {
  if (!dateStr) return null;
  const dObj = new Date(dateStr);
  if (Number.isNaN(dObj.getTime())) return null;
  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const d = dObj.getDate().toString().padStart(2, '0');
  const m = months[dObj.getMonth()];
  const y = dObj.getFullYear();
  const h = dObj.getHours().toString().padStart(2, '0');
  const min = dObj.getMinutes().toString().padStart(2, '0');
  const s = dObj.getSeconds().toString().padStart(2, '0');
  return `${d} ${m} ${y} ${h}:${min}:${s}`;
}

// ── PUT /api/vouchers/:id — Update voucher (MAC, status, masa aktif) ─────────
router.put('/:id', asyncHandler(async (req, res) => {
  const schema = Joi.object({
    mac_address:   Joi.string().max(20).allow('', null),
    status:        Joi.string().valid('Unused', 'Active'),
    ip_address:    Joi.string().max(20).allow('', null),
    expires_at:    Joi.date().iso().allow('', null),
    quota_seconds: Joi.number().integer().min(0).allow(null),
  });
  const { error, value } = schema.validate(req.body);
  if (error) throw error;

  const fields = [];
  const params = [];
  for (const [k, v] of Object.entries(value)) {
    if (v !== undefined) {
      fields.push(`${k} = $${params.length + 1}`);
      params.push(v === '' ? null : v);
    }
  }
  if (!fields.length) throw createError(400, 'Tidak ada data yang diupdate');

  params.push(req.params.id);
  const result = await db.query(
    `UPDATE vouchers SET ${fields.join(', ')} WHERE id = $${params.length} RETURNING *`,
    params
  );
  if (!result.rows[0]) throw createError(404, 'Voucher tidak ditemukan');

  const updated = result.rows[0];

  // Re-sync FreeRADIUS attributes if expiry or quota changed
  if (value.expires_at !== undefined || value.quota_seconds !== undefined) {
    const pkgRes = await db.query('SELECT * FROM packages WHERE id = $1', [updated.package_id]);
    const pkg = pkgRes.rows[0];
    if (pkg) {
      const groupName = radius.buildGroupName(pkg);
      const rateLimit = radius.buildRateLimit(pkg);
      const replyAttrs = {};
      const checkAttrs = {};

      if (rateLimit) replyAttrs['Mikrotik-Rate-Limit'] = rateLimit;
      if (updated.expires_at) {
        const expiration = formatRadiusExpiration(updated.expires_at);
        if (expiration) checkAttrs['Expiration'] = expiration;
      } else {
        const validitySecs = parseTimeToSeconds(pkg.validity);
        if (validitySecs > 0) checkAttrs['Expire-After'] = validitySecs;
      }
      if (updated.quota_seconds && updated.quota_seconds > 0) {
        checkAttrs['Max-All-Session'] = updated.quota_seconds;
      }

      try {
        await radius.syncUserToRadius(updated.code, updated.password, groupName, replyAttrs, checkAttrs);
      } catch (syncErr) {
        console.warn(`[VoucherUpdate] syncUserToRadius failed for ${updated.code}:`, syncErr.message);
      }
    }
  }

  await cacheDelPattern('vouchers:*');
  res.json({ success: true, data: updated, message: 'Voucher diperbarui' });
}));

// ── DELETE /api/vouchers/bulk — Bulk delete ───────────────────────────────────
router.delete('/bulk', asyncHandler(async (req, res) => {
  const { ids } = req.body;
  if (!Array.isArray(ids) || ids.length === 0) throw createError(400, 'IDs harus berupa array');

  const vRes = await db.query('SELECT code FROM vouchers WHERE id = ANY($1::int[])', [ids]);
  await db.query('DELETE FROM vouchers WHERE id = ANY($1::int[])', [ids]);

  for (const v of vRes.rows) await radius.removeUserFromRadius(v.code);

  await cacheDelPattern('vouchers:*');
  await cacheDelPattern('stats:*');
  res.json({ success: true, message: `${vRes.rows.length} voucher dihapus` });
}));

// ── DELETE /api/vouchers/:id ─────────────────────────────────────────────────
router.delete('/:id', asyncHandler(async (req, res) => {
  const vRes = await db.query('SELECT * FROM vouchers WHERE id = $1', [req.params.id]);
  if (!vRes.rows[0]) throw createError(404, 'Voucher tidak ditemukan');

  await db.query('DELETE FROM vouchers WHERE id = $1', [req.params.id]);
  await radius.removeUserFromRadius(vRes.rows[0].code);
  await cacheDelPattern('vouchers:*');
  await cacheDelPattern('stats:*');
  res.json({ success: true, message: `Voucher ${vRes.rows[0].code} dihapus` });
}));

// ── POST /api/vouchers/:id/disconnect — Force disconnect / kick ───────────────
router.post('/:id/disconnect', asyncHandler(async (req, res) => {
  const vRes = await db.query('SELECT * FROM vouchers WHERE id = $1', [req.params.id]);
  if (!vRes.rows[0]) throw createError(404, 'Voucher tidak ditemukan');
  let v = vRes.rows[0];

  // Send physical disconnect command to NAS (Mikrotik) if it's active
  if (v.status === 'Active') {
    const sessRes = await db.query(`
      SELECT nasipaddress::text, acctsessionid, framedipaddress::text AS framed_ip
      FROM radacct
      WHERE username = $1 AND acctstoptime IS NULL
      ORDER BY acctstarttime DESC
      LIMIT 1
    `, [v.code]);
    if (sessRes.rows[0]) {
      const { nasipaddress, acctsessionid, framed_ip } = sessRes.rows[0];
      if (nasipaddress) {
        await radius.sendDisconnectRequest(v.code, nasipaddress, acctsessionid, framed_ip);
      }
    }
  }

  // Close active session in radacct (which updates used_bytes and used_seconds in vouchers table via trigger)
  await db.query(`
    UPDATE radacct
    SET acctstoptime = NOW(),
        acctsessiontime = EXTRACT(EPOCH FROM (NOW() - acctstarttime))::integer,
        acctterminatecause = 'Admin Reset'
    WHERE username = $1 AND acctstoptime IS NULL
  `, [v.code]);

  // Fetch updated voucher details (with correct used_bytes and used_seconds)
  const vUpdatedRes = await db.query('SELECT * FROM vouchers WHERE id = $1', [req.params.id]);
  if (vUpdatedRes.rows[0]) {
    v = vUpdatedRes.rows[0];
  }

  // Move to voucher_logs with reason 'admin_kick'
  const client = await db.getClient();
  try {
    await client.query('BEGIN');

    await client.query(`
      INSERT INTO voucher_logs (
        original_id, code, password, package_id, package_name,
        price, mac_address, ip_address, activated_at, expired_at,
        used_bytes, session_id, expire_reason, created_at, moved_at, created_by,
        quota_seconds, used_seconds
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NOW(),$10,$11,'admin_kick',$12,NOW(),$13,$14,$15)
    `, [v.id, v.code, v.password, v.package_id, v.package_name,
        v.price, v.mac_address, v.ip_address, v.activated_at,
        v.used_bytes, v.session_id, v.created_at, v.created_by,
        v.quota_seconds, v.used_seconds]);

    await client.query('DELETE FROM vouchers WHERE id = $1', [v.id]);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  // Remove from RADIUS
  await radius.removeUserFromRadius(v.code);
  await cacheDelPattern('vouchers:*');

  res.json({ success: true, message: `Sesi voucher ${v.code} diputus` });
}));

// ── POST /api/vouchers/expire-now — Manual trigger ───────────────────────────
router.post('/expire-now', asyncHandler(async (req, res) => {
  const count = await runExpireVouchers();
  res.json({ success: true, message: `${count} voucher dipindahkan ke log` });
}));

module.exports = router;
