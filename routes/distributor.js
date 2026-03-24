const express = require('express');
const router  = express.Router();
const multer  = require('multer');
const XLSX    = require('xlsx');
const { pool } = require('../db');

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });

function num(v) { const f = parseFloat(v); return isNaN(f) ? 0 : f; }
function str(v) { return (v || '').toString().trim(); }

// ── POST /api/distributor/upload ──────────────────────────────────────────────
router.post('/upload', upload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });

  try {
    const workbook = XLSX.read(req.file.buffer, { type: 'buffer', cellDates: true });
    const sheet    = workbook.Sheets[workbook.SheetNames[0]];

    // Fix broken dimension ref
    const allKeys = Object.keys(sheet).filter(k => !k.startsWith('!'));
    if (allKeys.length > 0) {
      const cells = allKeys.map(k => XLSX.utils.decode_cell(k));
      sheet['!ref'] = XLSX.utils.encode_range({
        s: { r:0, c:0 },
        e: { r: Math.max(...cells.map(c=>c.r)), c: Math.max(...cells.map(c=>c.c)) }
      });
    }

    const rawRows = XLSX.utils.sheet_to_json(sheet, { defval: '' });
    if (rawRows.length === 0) return res.status(400).json({ error: 'No data rows found in the file' });

    // Detect column names (case-insensitive)
    const sample = rawRows[0];
    function findKey(candidates) {
      const keys = Object.keys(sample);
      for (const c of candidates) {
        const f = keys.find(k => k.trim().toLowerCase() === c.toLowerCase());
        if (f) return f;
      }
      for (const c of candidates) {
        const f = keys.find(k => k.trim().toLowerCase().includes(c.toLowerCase()));
        if (f) return f;
      }
      return null;
    }
    const K = {
      dist:     findKey(['Distributor Name','Distributor','DistributorName']),
      team:     findKey(['Team']),
      code:     findKey(['Code']),
      skuId:    findKey(['SKU ID','SKUID']),
      skuName:  findKey(['SKU Name','SKUName','Product Name']),
      trade:    findKey(['TradePrice','Trade Price']),
      saleQty:  findKey(['Sale Quantity','SaleQuantity']),
      retQty:   findKey(['Return Quantity','ReturnQuantity']),
      netUnits: findKey(['Net Units','NetUnits']),
      bonusQty: findKey(['Bonus Quantity','BonusQuantity']),
      bonusVal: findKey(['Bonus Value','BonusValue']),
      discount: findKey(['Discount']),
      gross:    findKey(['Gross Value','GrossValue']),
      retVal:   findKey(['Return Units Value','ReturnUnitsValue']),
      netVal:   findKey(['Net Value','NetValue']),
    };

    const g = (r, key) => key ? r[key] : '';
    const uploadDate = new Date().toISOString().split('T')[0];

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const chunkSize = 500;
      let inserted = 0;

      for (let i = 0; i < rawRows.length; i += chunkSize) {
        const chunk  = rawRows.slice(i, i + chunkSize);
        const values = [];
        const params = [];
        let pIdx = 1;

        chunk.forEach(r => {
          values.push(`($${pIdx},$${pIdx+1},$${pIdx+2},$${pIdx+3},$${pIdx+4},$${pIdx+5},$${pIdx+6},$${pIdx+7},$${pIdx+8},$${pIdx+9},$${pIdx+10},$${pIdx+11},$${pIdx+12},$${pIdx+13},$${pIdx+14},$${pIdx+15},$${pIdx+16})`);
          params.push(
            str(g(r,K.dist))||'Unknown', str(g(r,K.team))||'Unknown',
            str(g(r,K.code)), str(g(r,K.skuId)),
            str(g(r,K.skuName))||'Unknown',
            num(g(r,K.trade)),  num(g(r,K.saleQty)), num(g(r,K.retQty)),
            num(g(r,K.netUnits)), num(g(r,K.bonusQty)), num(g(r,K.bonusVal)),
            num(g(r,K.discount)), num(g(r,K.gross)), num(g(r,K.retVal)),
            num(g(r,K.netVal)), uploadDate
          );
          pIdx += 17;
        });

        await client.query(
          `INSERT INTO distributor_sales
           (distributor_name,team,code,sku_id,sku_name,trade_price,sale_qty,return_qty,
            net_units,bonus_qty,bonus_value,discount,gross_value,return_value,net_value,upload_date)
           VALUES ${values.join(',')}`,
          params
        );
        inserted += chunk.length;
      }

      await client.query(
        'INSERT INTO upload_history (file_type, file_name, row_count) VALUES ($1,$2,$3)',
        ['distributor', req.file.originalname, inserted]
      );

      await client.query('COMMIT');
      res.json({ success: true, rowCount: inserted, uploadDate, message: `${inserted.toLocaleString()} rows uploaded` });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    console.error('Distributor upload error:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/distributor/dashboard ────────────────────────────────────────────
// Returns DIST_DATA summary (same shape as distData.js)
router.get('/dashboard', async (req, res) => {
  try {
    const uploadDate = req.query.upload_date || null;
    const filter = uploadDate ? `WHERE upload_date = $1` : '';
    const params = uploadDate ? [uploadDate] : [];

    const [sumR, distR, skuR, teamR] = await Promise.all([
      pool.query(`SELECT
        ROUND(SUM(net_value)::numeric,2)   AS "totalNetValue",
        ROUND(SUM(gross_value)::numeric,2) AS "totalGrossValue",
        ROUND(SUM(net_units)::numeric,2)   AS "totalNetUnits",
        ROUND(SUM(sale_qty)::numeric,2)    AS "totalSaleQty",
        ROUND(SUM(return_qty)::numeric,2)  AS "totalReturnQty",
        ROUND(SUM(discount)::numeric,2)    AS "totalDiscount",
        ROUND(SUM(bonus_value)::numeric,2) AS "totalBonusValue",
        COUNT(DISTINCT distributor_name)   AS "totalDistributors",
        COUNT(DISTINCT sku_name)           AS "totalSKUs",
        COUNT(DISTINCT team)               AS "totalTeams"
        FROM distributor_sales ${filter}`, params),

      pool.query(`SELECT distributor_name AS "DistName",
        ROUND(SUM(net_value)::numeric,2)  AS "NetValue",
        ROUND(SUM(net_units)::numeric,2)  AS "NetUnits",
        ROUND(SUM(sale_qty)::numeric,2)   AS "SaleQty",
        ROUND(SUM(return_qty)::numeric,2) AS "ReturnQty",
        COUNT(DISTINCT sku_name)          AS "SKUCount"
        FROM distributor_sales ${filter}
        ${filter ? 'AND' : 'WHERE'} distributor_name != 'Unknown'
        GROUP BY distributor_name ORDER BY "NetValue" DESC LIMIT 15`
        .replace('WHERE AND','WHERE'), params),

      pool.query(`SELECT sku_name AS "SKUName",
        ROUND(SUM(net_value)::numeric,2)   AS "NetValue",
        ROUND(SUM(net_units)::numeric,2)   AS "NetUnits",
        ROUND(SUM(sale_qty)::numeric,2)    AS "SaleQty",
        ROUND(SUM(return_qty)::numeric,2)  AS "ReturnQty",
        ROUND(SUM(gross_value)::numeric,2) AS "GrossValue",
        ROUND(SUM(discount)::numeric,2)    AS "Discount"
        FROM distributor_sales ${filter}
        GROUP BY sku_name ORDER BY "NetValue" DESC LIMIT 15`, params),

      pool.query(`SELECT team AS "TeamName",
        ROUND(SUM(net_value)::numeric,2)   AS "NetValue",
        ROUND(SUM(net_units)::numeric,2)   AS "NetUnits",
        ROUND(SUM(sale_qty)::numeric,2)    AS "SaleQty",
        ROUND(SUM(return_qty)::numeric,2)  AS "ReturnQty",
        ROUND(SUM(gross_value)::numeric,2) AS "GrossValue",
        ROUND(SUM(discount)::numeric,2)    AS "Discount"
        FROM distributor_sales ${filter}
        WHERE team != 'Unknown'
        GROUP BY team ORDER BY "NetValue" DESC`, params),
    ]);

    const s = sumR.rows[0];
    res.json({
      summary: {
        totalNetValue:    parseFloat(s.totalNetValue)||0,
        totalGrossValue:  parseFloat(s.totalGrossValue)||0,
        totalNetUnits:    parseFloat(s.totalNetUnits)||0,
        totalSaleQty:     parseFloat(s.totalSaleQty)||0,
        totalReturnQty:   parseFloat(s.totalReturnQty)||0,
        totalDiscount:    parseFloat(s.totalDiscount)||0,
        totalBonusValue:  parseFloat(s.totalBonusValue)||0,
        totalDistributors:parseInt(s.totalDistributors)||0,
        totalSKUs:        parseInt(s.totalSKUs)||0,
        totalTeams:       parseInt(s.totalTeams)||0,
      },
      distributors: distR.rows.map(r=>({...r,NetValue:parseFloat(r.NetValue),NetUnits:parseFloat(r.NetUnits),SaleQty:parseFloat(r.SaleQty),ReturnQty:parseFloat(r.ReturnQty),SKUCount:parseInt(r.SKUCount)})),
      skus:         skuR.rows.map(r=>({...r,NetValue:parseFloat(r.NetValue),NetUnits:parseFloat(r.NetUnits),SaleQty:parseFloat(r.SaleQty),ReturnQty:parseFloat(r.ReturnQty),GrossValue:parseFloat(r.GrossValue),Discount:parseFloat(r.Discount)})),
      teams:        teamR.rows.map(r=>({...r,NetValue:parseFloat(r.NetValue),NetUnits:parseFloat(r.NetUnits),SaleQty:parseFloat(r.SaleQty),ReturnQty:parseFloat(r.ReturnQty),GrossValue:parseFloat(r.GrossValue),Discount:parseFloat(r.Discount)})),
    });
  } catch (err) {
    console.error('Distributor dashboard error:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/distributor/hierarchy ────────────────────────────────────────────
// Returns DIST_HIERARCHY object (same shape as distHierarchy.js)
router.get('/hierarchy', async (req, res) => {
  try {
    const uploadDate = req.query.upload_date || null;
    const filter = uploadDate ? `WHERE upload_date = $1` : '';
    const params = uploadDate ? [uploadDate] : [];

    const { rows } = await pool.query(`
      SELECT team, distributor_name, sku_name,
             ROUND(SUM(net_value)::numeric,2)   AS nv,
             ROUND(SUM(net_units)::numeric,2)   AS nu,
             ROUND(SUM(sale_qty)::numeric,2)    AS sq,
             ROUND(SUM(return_qty)::numeric,2)  AS rq,
             ROUND(SUM(gross_value)::numeric,2) AS gv,
             ROUND(SUM(discount)::numeric,2)    AS d
      FROM distributor_sales ${filter}
      GROUP BY team, distributor_name, sku_name
      ORDER BY team, distributor_name, nv DESC
    `, params);

    // Build hierarchy
    const H = {};
    rows.forEach(r => {
      const t = r.team, dn = r.distributor_name;
      if (!H[t]) H[t] = {};
      if (!H[t][dn]) H[t][dn] = { tv:0, tu:0, sq:0, rq:0, sc:0, skus:[] };
      const D = H[t][dn];
      const nv = parseFloat(r.nv), nu = parseFloat(r.nu);
      D.tv += nv; D.tu += nu;
      D.sq += parseFloat(r.sq); D.rq += parseFloat(r.rq);
      if (nv !== 0 || nu !== 0) {
        D.skus.push({ n:r.sku_name, v:nv, u:nu,
          sq:parseFloat(r.sq), rq:parseFloat(r.rq),
          gv:parseFloat(r.gv), d:parseFloat(r.d) });
      }
    });

    // Round totals, set sc
    Object.values(H).forEach(dists => {
      Object.values(dists).forEach(D => {
        D.tv = Math.round(D.tv*100)/100;
        D.tu = Math.round(D.tu*100)/100;
        D.sq = Math.round(D.sq*100)/100;
        D.rq = Math.round(D.rq*100)/100;
        D.sc = D.skus.length;
        D.skus.sort((a,b) => b.v - a.v);
      });
    });

    res.json(H);
  } catch (err) {
    console.error('Distributor hierarchy error:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/distributor/upload-dates ─────────────────────────────────────────
// Returns all upload dates so user can filter by date
router.get('/upload-dates', async (req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT DISTINCT upload_date, COUNT(*) AS row_count
      FROM distributor_sales
      GROUP BY upload_date ORDER BY upload_date DESC
    `);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/distributor/upload-info ─────────────────────────────────────────
router.get('/upload-info', async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT file_name, row_count, uploaded_at FROM upload_history
       WHERE file_type = 'distributor' ORDER BY uploaded_at DESC LIMIT 1`
    );
    if (rows.length === 0) return res.json({ hasData: false });
    res.json({ hasData: true, fileName: rows[0].file_name, rowCount: rows[0].row_count, uploadedAt: rows[0].uploaded_at });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
