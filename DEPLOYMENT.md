# PharmaDash – Deployment Guide
## Netlify (Frontend) + Render (Backend + PostgreSQL)

---

## FOLDER STRUCTURE

```
pharma-dashboard/
├── frontend/        ← deploy to Netlify  (contents of pharma-fixed/)
└── backend/         ← deploy to Render   (contents of pharma-backend/)
```

---

## STEP 1 — Create GitHub Repositories

You need TWO GitHub repos (or one repo with two folders).

Option A — Two separate repos (recommended):
1. Create repo: `pharma-dashboard-frontend`  → upload contents of `pharma-fixed/`
2. Create repo: `pharma-dashboard-backend`   → upload contents of `pharma-backend/`

Option B — One repo with two folders:
```
my-pharma-app/
├── frontend/   ← pharma-fixed/ contents
└── backend/    ← pharma-backend/ contents
```

---

## STEP 2 — Deploy Backend to Render

1. Go to https://render.com and sign up (free)
2. Click **"New +"** → **"Web Service"**
3. Connect your GitHub account → select `pharma-dashboard-backend` repo
4. Fill in settings:
   - **Name:** `pharma-dashboard-api`
   - **Region:** Choose closest to Pakistan (Singapore)
   - **Branch:** `main`
   - **Root Directory:** `backend` (if using one repo) or leave blank
   - **Runtime:** `Node`
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Plan:** `Free`
5. Click **"Advanced"** → **"Add Environment Variable"**:
   - Key: `NODE_ENV`  Value: `production`
6. Click **"Create Web Service"**
7. Wait ~2 minutes for deployment
8. Note your URL: `https://pharma-dashboard-api.onrender.com`

---

## STEP 3 — Create PostgreSQL Database on Render

1. In Render dashboard click **"New +"** → **"PostgreSQL"**
2. Fill in:
   - **Name:** `pharma-db`
   - **Region:** Same as your web service (Singapore)
   - **Plan:** `Free` (1GB storage)
3. Click **"Create Database"**
4. Once created, click on the database → copy **"Internal Database URL"**

---

## STEP 4 — Connect Database to Backend

1. Go to your Web Service in Render
2. Click **"Environment"** tab
3. Add environment variable:
   - Key: `DATABASE_URL`
   - Value: paste the Internal Database URL you copied
4. Also add:
   - Key: `FRONTEND_URL`
   - Value: `https://your-netlify-site.netlify.app` (you'll update this after step 5)
5. Click **"Save Changes"** — Render will auto-redeploy
6. Test: visit `https://pharma-dashboard-api.onrender.com/health`
   - Should return: `{"status":"ok","timestamp":"..."}`

---

## STEP 5 — Deploy Frontend to Netlify

1. Go to https://netlify.com and sign up (free)
2. Click **"Add new site"** → **"Import an existing project"**
3. Connect GitHub → select `pharma-dashboard-frontend` repo
4. Settings:
   - **Base directory:** `frontend` (if using one repo) or leave blank
   - **Build command:** leave empty
   - **Publish directory:** `.` (or `frontend/`)
5. Click **"Deploy site"**
6. Note your URL: `https://your-site-name.netlify.app`

---

## STEP 6 — Update Frontend API URL

1. Open `pharma-fixed/js/api.js`
2. Replace this line:
   ```javascript
   : 'https://YOUR-RENDER-APP-NAME.onrender.com';
   ```
   With your actual Render URL:
   ```javascript
   : 'https://pharma-dashboard-api.onrender.com';
   ```
3. Commit and push to GitHub — Netlify will auto-redeploy

---

## STEP 7 — Update CORS in Backend

1. In Render dashboard → your web service → Environment
2. Update `FRONTEND_URL` to your Netlify URL:
   `https://your-site-name.netlify.app`
3. Save → auto-redeploy

---

## STEP 8 — Test Everything

1. Open your Netlify URL
2. Site should load showing default data (same as before)
3. Go to the sidebar → click "Import Sales Excel" → upload your pharma Excel file
4. Progress overlay appears → "Uploading to database..."
5. Page reloads → data now comes from PostgreSQL database
6. Same for "Import Dist. File" on the distributor page

---

## LOCAL DEVELOPMENT

To run locally:

```bash
# Terminal 1 — Backend
cd pharma-backend
cp .env.example .env
# Edit .env with your local PostgreSQL connection string
npm install
npm run dev

# Terminal 2 — Frontend
cd pharma-fixed
# Open with Live Server in VS Code, or:
npx serve .
# Open http://localhost:5500
```

For local PostgreSQL:
- Install PostgreSQL: https://www.postgresql.org/download/
- Create database: `createdb pharmadb`
- Set DATABASE_URL in .env: `postgresql://postgres:password@localhost:5432/pharmadb`

---

## IMPORTANT NOTES

**Free tier limitations:**
- Render free web service sleeps after 15 min of inactivity
- First request after sleep takes ~30 seconds (wakes the server)
- PostgreSQL free tier: 1GB storage, 90-day retention
- Netlify: unlimited static hosting, 100GB bandwidth/month free

**Data persistence:**
- Once uploaded, data lives in PostgreSQL permanently
- Every upload ADDS rows (doesn't replace) — you accumulate history
- To clear data: use PostgreSQL admin panel on Render and run `DELETE FROM pharma_sales;`

**If you want to replace data on each upload:**
- In `backend/routes/pharma.js` uncomment this line:
  `// await client.query('DELETE FROM pharma_sales');`

---

## API ENDPOINTS REFERENCE

| Method | URL | Description |
|--------|-----|-------------|
| GET  | /health | Health check |
| POST | /api/pharma/upload | Upload pharma sales Excel |
| GET  | /api/pharma/dashboard | Get dashboard data (PHARMA_DATA) |
| GET  | /api/pharma/hierarchy | Get HOS hierarchy |
| GET  | /api/pharma/upload-info | Last upload info |
| POST | /api/distributor/upload | Upload distributor Excel |
| GET  | /api/distributor/dashboard | Get distributor data |
| GET  | /api/distributor/hierarchy | Get distributor hierarchy |
| GET  | /api/distributor/upload-dates | All upload dates |
| GET  | /api/distributor/upload-info | Last upload info |
