const express = require('express');
const router  = express.Router();
const multer  = require('multer');
const XLSX    = require('xlsx');
const { pool } = require('../db');

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });

// ── Helper: parse Excel date ──────────────────────────────────────────────────
function parseMonth(rawDate) {
  if (!rawDate) return null;
  if (rawDate instanceof Date) {
    return rawDate.getFullYear() + '-' + String(rawDate.getMonth() + 1).padStart(2, '0');
  }
  if (typeof rawDate === 'string' && rawDate.length >= 7) return rawDate.substring(0, 7);
  if (typeof rawDate === 'number' && rawDate > 0) {
    const d = new Date((rawDate - 25569) * 86400 * 1000);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
  }
  return null;
}

function num(v) { const f = parseFloat(v); return isNaN(f) ? 0 : f; }
function str(v) { return (v || '').toString().trim(); }

// ── POST /api/pharma/upload ───────────────────────────────────────────────────
router.post('/upload', upload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });

  try {
    const workbook  = XLSX.read(req.file.buffer, { type: 'buffer', cellDates: true });
    const sheet     = workbook.Sheets[workbook.SheetNames[0]];

    // Fix broken dimension ref (same fix as frontend)
    const allKeys = Object.keys(sheet).filter(k => !k.startsWith('!'));
    if (allKeys.length > 0) {
      const cells = allKeys.map(k => XLSX.utils.decode_cell(k));
      const maxR  = Math.max(...cells.map(c => c.r));
      const maxC  = Math.max(...cells.map(c => c.c));
      sheet['!ref'] = XLSX.utils.encode_range({ s:{r:0,c:0}, e:{r:maxR,c:maxC} });
    }

    const rawRows = XLSX.utils.sheet_to_json(sheet, { defval: '' });
    if (rawRows.length === 0) return res.status(400).json({ error: 'No data rows found in the file' });

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      // Optional: clear previous upload (comment out to keep history)
      // await client.query('DELETE FROM pharma_sales');

      // Batch insert in chunks of 500
      const chunkSize = 500;
      let inserted = 0;

      for (let i = 0; i < rawRows.length; i += chunkSize) {
        const chunk = rawRows.slice(i, i + chunkSize);
        const values = [];
        const params = [];
        let pIdx = 1;

        chunk.forEach(r => {
          const month = parseMonth(r.TranscationDate || r.TransactionDate || r.Date);
          values.push(`($${pIdx},$${pIdx+1},$${pIdx+2},$${pIdx+3},$${pIdx+4},$${pIdx+5},$${pIdx+6},$${pIdx+7},$${pIdx+8},$${pIdx+9},$${pIdx+10},$${pIdx+11},$${pIdx+12},$${pIdx+13},$${pIdx+14},$${pIdx+15},$${pIdx+16},$${pIdx+17})`);
          params.push(
            str(r.ZoneName), str(r.RegionName), str(r.DistributorName),
            str(r.RepName),   str(r.ChemistName)||'Unknown', str(r.ChemistType)||'Unknown',
            str(r.BrickReferenceName), str(r.InvoiceNumber),
            str(r.ProductName), str(r.BrandName),
            str(r.ASMName),  str(r.ASMTCode),
            str(r.HOSName),  str(r.HOSTCode),
            num(r.SaleValue), num(r.SaleUnits),
            str(r.SaleType), month
          );
          pIdx += 18;
        });

        await client.query(
          `INSERT INTO pharma_sales (zone_name,region_name,distributor_name,rep_name,chemist_name,chemist_type,brick_reference,invoice_number,product_name,brand_name,asm_name,asm_code,hos_name,hos_code,sale_value,sale_units,sale_type,month) VALUES ${values.join(',')}`,
          params
        );
        inserted += chunk.length;
      }

      // Log upload
      await client.query(
        'INSERT INTO upload_history (file_type, file_name, row_count) VALUES ($1,$2,$3)',
        ['pharma', req.file.originalname, inserted]
      );

      await client.query('COMMIT');
      res.json({ success: true, rowCount: inserted, message: `${inserted.toLocaleString()} rows uploaded` });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    console.error('Pharma upload error:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/pharma/dashboard ─────────────────────────────────────────────────
// Returns full PHARMA_DATA object (same shape as data.js)
router.get('/dashboard', async (req, res) => {
  try {
    const [
      summaryR, monthlyR, zonesR, brandsR,
      productsR, regionsR, repsR, asmsR,
      saleTypesR, topBrandsR
    ] = await Promise.all([
      // Summary
      pool.query(`
        SELECT
          ROUND(SUM(sale_value)::numeric, 2)       AS "totalSaleValue",
          ROUND(SUM(sale_units)::numeric, 2)        AS "totalUnits",
          COUNT(*)                                  AS "totalTransactions",
          COUNT(DISTINCT product_name)              AS "totalProducts",
          COUNT(DISTINCT region_name)               AS "totalRegions",
          COUNT(DISTINCT rep_name)                  AS "totalReps",
          COUNT(DISTINCT brand_name)                AS "totalBrands",
          COUNT(DISTINCT distributor_name)          AS "totalDistributors"
        FROM pharma_sales
      `),
      // Monthly
      pool.query(`
        SELECT month AS "Month",
               ROUND(SUM(sale_value)::numeric,2) AS "SaleValue",
               ROUND(SUM(sale_units)::numeric,2) AS "Units",
               COUNT(*) AS "Transactions"
        FROM pharma_sales WHERE month IS NOT NULL
        GROUP BY month ORDER BY month
      `),
      // Zones
      pool.query(`
        SELECT zone_name AS "ZoneName",
               ROUND(SUM(sale_value)::numeric,2) AS "SaleValue"
        FROM pharma_sales WHERE zone_name != ''
        GROUP BY zone_name ORDER BY "SaleValue" DESC
      `),
      // Top 10 Brands
      pool.query(`
        SELECT brand_name AS "BrandName",
               ROUND(SUM(sale_value)::numeric,2) AS "SaleValue",
               ROUND(SUM(sale_units)::numeric,2)  AS "Units"
        FROM pharma_sales WHERE brand_name != ''
        GROUP BY brand_name ORDER BY "SaleValue" DESC LIMIT 10
      `),
      // Top 15 Products
      pool.query(`
        SELECT product_name AS "ProductName",
               ROUND(SUM(sale_value)::numeric,2) AS "SaleValue",
               ROUND(SUM(sale_units)::numeric,2)  AS "Units"
        FROM pharma_sales WHERE product_name != ''
        GROUP BY product_name ORDER BY "SaleValue" DESC LIMIT 15
      `),
      // Top 12 Regions
      pool.query(`
        SELECT region_name AS "RegionName",
               ROUND(SUM(sale_value)::numeric,2) AS "SaleValue",
               COUNT(*) AS "Transactions"
        FROM pharma_sales WHERE region_name != ''
        GROUP BY region_name ORDER BY "SaleValue" DESC LIMIT 12
      `),
      // Top 15 Reps
      pool.query(`
        SELECT rep_name AS "RepName",
               ROUND(SUM(sale_value)::numeric,2) AS "SaleValue",
               COUNT(*) AS "Transactions"
        FROM pharma_sales WHERE rep_name != ''
        GROUP BY rep_name ORDER BY "SaleValue" DESC LIMIT 15
      `),
      // Top 10 ASMs
      pool.query(`
        SELECT asm_name AS "ASMName",
               ROUND(SUM(sale_value)::numeric,2) AS "SaleValue"
        FROM pharma_sales WHERE asm_name != ''
        GROUP BY asm_name ORDER BY "SaleValue" DESC LIMIT 10
      `),
      // Sale types
      pool.query(`
        SELECT sale_type AS "SaleType",
               ROUND(SUM(sale_value)::numeric,2) AS "SaleValue",
               COUNT(*) AS "Count"
        FROM pharma_sales WHERE sale_type != ''
        GROUP BY sale_type
      `),
      // Monthly top 3 brands
      pool.query(`
        WITH top3 AS (
          SELECT brand_name FROM pharma_sales WHERE brand_name != ''
          GROUP BY brand_name ORDER BY SUM(sale_value) DESC LIMIT 3
        )
        SELECT b.brand_name, s.month,
               ROUND(SUM(s.sale_value)::numeric,2) AS val
        FROM pharma_sales s
        JOIN top3 b ON s.brand_name = b.brand_name
        WHERE s.month IS NOT NULL
        GROUP BY b.brand_name, s.month
        ORDER BY b.brand_name, s.month
      `)
    ]);

    // Build monthlyTopBrands object
    const monthlyTopBrands = {};
    topBrandsR.rows.forEach(r => {
      if (!monthlyTopBrands[r.brand_name]) monthlyTopBrands[r.brand_name] = {};
      monthlyTopBrands[r.brand_name][r.month] = parseFloat(r.val);
    });

    const s = summaryR.rows[0];
    res.json({
      summary: {
        totalSaleValue:    parseFloat(s.totalSaleValue)    || 0,
        totalUnits:        parseFloat(s.totalUnits)        || 0,
        totalTransactions: parseInt(s.totalTransactions)   || 0,
        totalProducts:     parseInt(s.totalProducts)       || 0,
        totalRegions:      parseInt(s.totalRegions)        || 0,
        totalReps:         parseInt(s.totalReps)           || 0,
        totalBrands:       parseInt(s.totalBrands)         || 0,
        totalDistributors: parseInt(s.totalDistributors)   || 0,
      },
      monthly:         monthlyR.rows.map(r => ({ ...r, SaleValue: parseFloat(r.SaleValue), Units: parseFloat(r.Units), Transactions: parseInt(r.Transactions) })),
      zones:           zonesR.rows.map(r => ({ ...r, SaleValue: parseFloat(r.SaleValue) })),
      brands:          brandsR.rows.map(r => ({ ...r, SaleValue: parseFloat(r.SaleValue), Units: parseFloat(r.Units) })),
      products:        productsR.rows.map(r => ({ ...r, SaleValue: parseFloat(r.SaleValue), Units: parseFloat(r.Units) })),
      regions:         regionsR.rows.map(r => ({ ...r, SaleValue: parseFloat(r.SaleValue), Transactions: parseInt(r.Transactions) })),
      reps:            repsR.rows.map(r => ({ ...r, SaleValue: parseFloat(r.SaleValue), Transactions: parseInt(r.Transactions) })),
      asms:            asmsR.rows.map(r => ({ ...r, SaleValue: parseFloat(r.SaleValue) })),
      saleTypes:       saleTypesR.rows.map(r => ({ ...r, SaleValue: parseFloat(r.SaleValue), Count: parseInt(r.Count) })),
      monthlyTopBrands,
    });
  } catch (err) {
    console.error('Dashboard query error:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/pharma/hierarchy ─────────────────────────────────────────────────
// Returns HOS_HIERARCHY object (same shape as hierarchy.js)
router.get('/hierarchy', async (req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT hos_name, hos_code, asm_name, asm_code,
             rep_name, region_name,
             ROUND(SUM(sale_value)::numeric,2)  AS sale_value,
             ROUND(SUM(sale_units)::numeric,2)   AS sale_units,
             COUNT(*)                            AS txns,
             COUNT(DISTINCT brand_name)          AS brands,
             COUNT(DISTINCT chemist_name)        AS customers,
             month
      FROM pharma_sales
      WHERE hos_name != ''
      GROUP BY hos_name, hos_code, asm_name, asm_code, rep_name, region_name, month
      ORDER BY hos_name, asm_name, rep_name, month
    `);

    // Build hierarchy in JS (same logic as hierarchy.js)
    const hierarchy = {};
    rows.forEach(r => {
      const hos = r.hos_name, asm = r.asm_name, rep = r.rep_name;
      if (!hierarchy[hos]) {
        hierarchy[hos] = { name:hos, hosCode:r.hos_code, saleValue:0, units:0, txns:0, brands:0, customers:0, monthly:{}, asms:{} };
      }
      const H = hierarchy[hos];
      H.saleValue += parseFloat(r.sale_value);
      H.units     += parseFloat(r.sale_units);
      H.txns      += parseInt(r.txns);
      if (r.month) H.monthly[r.month] = (H.monthly[r.month]||0) + parseFloat(r.sale_value);

      if (asm) {
        if (!H.asms[asm]) H.asms[asm] = { name:asm, asmCode:r.asm_code, saleValue:0, units:0, txns:0, reps:{} };
        const A = H.asms[asm];
        A.saleValue += parseFloat(r.sale_value);
        A.units     += parseFloat(r.sale_units);
        A.txns      += parseInt(r.txns);

        if (rep) {
          if (!A.reps[rep]) A.reps[rep] = { name:rep, saleValue:0, units:0, txns:0, brands:0, customers:0 };
          const R = A.reps[rep];
          R.saleValue += parseFloat(r.sale_value);
          R.units     += parseFloat(r.sale_units);
          R.txns      += parseInt(r.txns);
          R.brands    = parseInt(r.brands);
          R.customers = parseInt(r.customers);
        }
      }
    });

    // Convert asms/reps from objects to sorted arrays
    const result = {};
    Object.entries(hierarchy).forEach(([hosName, H]) => {
      const asmsArr = Object.values(H.asms).map(A => ({
        ...A,
        saleValue: Math.round(A.saleValue * 100)/100,
        units:     Math.round(A.units * 100)/100,
        reps: Object.values(A.reps).map(R => ({ ...R, saleValue: Math.round(R.saleValue*100)/100, units: Math.round(R.units*100)/100 })).sort((a,b)=>b.saleValue-a.saleValue),
      })).sort((a,b)=>b.saleValue-a.saleValue);

      result[hosName] = {
        name: hosName, hosCode: H.hosCode,
        saleValue: Math.round(H.saleValue*100)/100,
        units:     Math.round(H.units*100)/100,
        txns: H.txns, brands: H.brands, customers: H.customers,
        monthly: H.monthly, asms: asmsArr,
      };
    });

    res.json(result);
  } catch (err) {
    console.error('Hierarchy query error:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/pharma/upload-info ───────────────────────────────────────────────
router.get('/upload-info', async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT file_name, row_count, uploaded_at FROM upload_history
       WHERE file_type = 'pharma' ORDER BY uploaded_at DESC LIMIT 1`
    );
    if (rows.length === 0) return res.json({ hasData: false });
    res.json({ hasData: true, fileName: rows[0].file_name, rowCount: rows[0].row_count, uploadedAt: rows[0].uploaded_at });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
