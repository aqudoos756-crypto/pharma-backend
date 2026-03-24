const { Pool } = require('pg');
require('dotenv').config();

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
});

// ── Create all tables if they don't exist ─────────────────────────────────────
async function initDB() {
  const client = await pool.connect();
  try {
    await client.query(`
      -- ── Pharma sales transactions ───────────────────────────────────────────
      CREATE TABLE IF NOT EXISTS pharma_sales (
        id                  SERIAL PRIMARY KEY,
        zone_name           VARCHAR(100),
        region_name         VARCHAR(100),
        distributor_name    VARCHAR(200),
        rep_name            VARCHAR(200),
        chemist_name        VARCHAR(200),
        chemist_type        VARCHAR(100),
        brick_reference     VARCHAR(200),
        invoice_number      VARCHAR(100),
        product_name        VARCHAR(300),
        brand_name          VARCHAR(200),
        asm_name            VARCHAR(200),
        asm_code            VARCHAR(100),
        hos_name            VARCHAR(200),
        hos_code            VARCHAR(100),
        sale_value          NUMERIC(14,2) DEFAULT 0,
        sale_units          NUMERIC(12,2) DEFAULT 0,
        sale_type           VARCHAR(10),
        month               VARCHAR(7),
        uploaded_at         TIMESTAMP DEFAULT NOW()
      );

      -- ── Distributor sale report ──────────────────────────────────────────────
      CREATE TABLE IF NOT EXISTS distributor_sales (
        id                  SERIAL PRIMARY KEY,
        distributor_name    VARCHAR(200),
        team                VARCHAR(100),
        code                VARCHAR(50),
        sku_id              VARCHAR(50),
        sku_name            VARCHAR(300),
        trade_price         NUMERIC(12,2) DEFAULT 0,
        sale_qty            NUMERIC(12,2) DEFAULT 0,
        return_qty          NUMERIC(12,2) DEFAULT 0,
        net_units           NUMERIC(12,2) DEFAULT 0,
        bonus_qty           NUMERIC(12,2) DEFAULT 0,
        bonus_value         NUMERIC(12,2) DEFAULT 0,
        discount            NUMERIC(12,2) DEFAULT 0,
        gross_value         NUMERIC(14,2) DEFAULT 0,
        return_value        NUMERIC(14,2) DEFAULT 0,
        net_value           NUMERIC(14,2) DEFAULT 0,
        upload_date         DATE,
        uploaded_at         TIMESTAMP DEFAULT NOW()
      );

      -- ── Upload history ───────────────────────────────────────────────────────
      CREATE TABLE IF NOT EXISTS upload_history (
        id           SERIAL PRIMARY KEY,
        file_type    VARCHAR(20) NOT NULL,  -- 'pharma' or 'distributor'
        file_name    VARCHAR(300),
        row_count    INTEGER,
        uploaded_at  TIMESTAMP DEFAULT NOW()
      );

      -- ── Indexes for fast queries ─────────────────────────────────────────────
      CREATE INDEX IF NOT EXISTS idx_pharma_month         ON pharma_sales(month);
      CREATE INDEX IF NOT EXISTS idx_pharma_zone          ON pharma_sales(zone_name);
      CREATE INDEX IF NOT EXISTS idx_pharma_brand         ON pharma_sales(brand_name);
      CREATE INDEX IF NOT EXISTS idx_pharma_rep           ON pharma_sales(rep_name);
      CREATE INDEX IF NOT EXISTS idx_pharma_hos           ON pharma_sales(hos_name);
      CREATE INDEX IF NOT EXISTS idx_dist_team            ON distributor_sales(team);
      CREATE INDEX IF NOT EXISTS idx_dist_name            ON distributor_sales(distributor_name);
      CREATE INDEX IF NOT EXISTS idx_dist_sku             ON distributor_sales(sku_name);
      CREATE INDEX IF NOT EXISTS idx_dist_upload_date     ON distributor_sales(upload_date);
    `);
    console.log('✅ Database tables ready');
  } catch (err) {
    console.error('❌ DB init error:', err.message);
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { pool, initDB };
