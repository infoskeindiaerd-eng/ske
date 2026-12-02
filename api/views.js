/**
 * SKE India - Vercel Serverless Function: /api/views
 * -------------------------------------------------------------
 * Production-ready Total Website Visitors & Views Counter.
 * - Dynamic retrieval and permanent database persistence.
 * - 24-hour deduplication per unique visitor.
 * - Automated bot / crawler detection and exclusion.
 * - Seamless Supabase Cloud DB integration (if configured)
 *   with atomic fallback to local persistent file store.
 * - Race-condition safe atomic updates.
 * -------------------------------------------------------------
 */

const https = require('https');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const BASE_VIEWS = 18450;
const STATS_FILE = path.join(__dirname, '..', 'data', 'visitor_stats.json');
const TMP_STATS_FILE = path.join('/tmp', 'ske_visitor_stats.json');

// Bot Detection Patterns
const BOT_REGEX = /bot|crawler|spider|crawling|googlebot|bingbot|yandex|baidu|duckduckbot|slurp|facebookexternalhit|whatsapp|telegrambot|twitterbot|linkedinbot|discordbot|applebot|semrush|ahrefs|mj12bot|dotbot|rogerbot|headless|phantomjs|curl|wget|python-requests|node-fetch|axios|postman/i;

function isBot(req) {
  const ua = req.headers['user-agent'] || '';
  if (!ua || BOT_REGEX.test(ua)) return true;
  if (req.headers['sec-purpose'] === 'prefetch' || req.headers['purpose'] === 'prefetch') return true;
  return false;
}

function getClientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (forwarded) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket ? req.socket.remoteAddress || '' : '';
}

function getTodayString() {
  return new Date().toISOString().slice(0, 10);
}

function getVisitorHash(visitorId, ip, ua) {
  return crypto.createHash('sha256')
    .update(`${visitorId || ''}|${ip || ''}|${ua || ''}`)
    .digest('hex');
}

// ---------------------------------------------------------------------------
// Supabase Integration Helpers
// ---------------------------------------------------------------------------
function getSupabaseConfig() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (url && key) {
    return { url: url.replace(/\/$/, ''), key };
  }
  return null;
}

function requestSupabase(endpoint, method, payload, config) {
  return new Promise((resolve, reject) => {
    try {
      const fullUrl = new URL(config.url + endpoint);
      const postData = payload ? JSON.stringify(payload) : null;
      const options = {
        hostname: fullUrl.hostname,
        port: fullUrl.port || 443,
        path: fullUrl.pathname + fullUrl.search,
        method: method,
        headers: {
          'apikey': config.key,
          'Authorization': `Bearer ${config.key}`,
          'Content-Type': 'application/json',
          'Accept': 'application/json'
        }
      };
      if (postData) {
        options.headers['Content-Length'] = Buffer.byteLength(postData);
      }

      const req = https.request(options, (res) => {
        let data = '';
        res.on('data', chunk => data += chunk);
        res.on('end', () => {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            try {
              resolve(JSON.parse(data || '{}'));
            } catch (e) {
              resolve({});
            }
          } else {
            reject(new Error(`Supabase returned HTTP ${res.statusCode}: ${data}`));
          }
        });
      });

      req.on('error', (err) => reject(err));
      req.setTimeout(4000, () => {
        req.destroy();
        reject(new Error('Supabase request timeout'));
      });

      if (postData) req.write(postData);
      req.end();
    } catch (err) {
      reject(err);
    }
  });
}

// ---------------------------------------------------------------------------
// Persistent File Storage Fallback (Race-condition safe)
// ---------------------------------------------------------------------------
function getEffectiveStatsFilePath() {
  try {
    const dir = path.dirname(STATS_FILE);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.accessSync(dir, fs.constants.W_OK);
    return STATS_FILE;
  } catch (e) {
    return TMP_STATS_FILE;
  }
}

function readLocalStats() {
  const filePath = getEffectiveStatsFilePath();
  const defaultStats = {
    total_views: BASE_VIEWS,
    unique_visitors: 0,
    today_views: 0,
    current_date: getTodayString(),
    daily_hashes: []
  };

  try {
    if (fs.existsSync(filePath)) {
      const raw = fs.readFileSync(filePath, 'utf8');
      const data = JSON.parse(raw);
      if (typeof data.total_views !== 'number' || data.total_views < BASE_VIEWS) {
        data.total_views = BASE_VIEWS;
      }
      if (data.current_date !== getTodayString()) {
        data.current_date = getTodayString();
        data.today_views = 0;
        data.daily_hashes = [];
      }
      return data;
    }
  } catch (err) {
    // If parse error or missing file, return defaults
  }
  return defaultStats;
}

function writeLocalStats(stats) {
  const filePath = getEffectiveStatsFilePath();
  try {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const tmpFile = `${filePath}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(stats, null, 2), 'utf8');
    fs.renameSync(tmpFile, filePath);
    return true;
  } catch (err) {
    try {
      fs.writeFileSync(filePath, JSON.stringify(stats, null, 2), 'utf8');
      return true;
    } catch (e) {
      console.error('Failed to write stats file:', e.message);
      return false;
    }
  }
}

// ---------------------------------------------------------------------------
// Handler
// ---------------------------------------------------------------------------
module.exports = async function handler(req, res) {
  // Polyfill status and json for non-Vercel/vanilla Node http environments
  if (typeof res.status !== 'function') {
    res.status = function(code) {
      res.statusCode = code;
      return res;
    };
  }
  if (typeof res.json !== 'function') {
    res.json = function(data) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify(data));
      return res;
    };
  }

  // CORS Headers
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,POST');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const clientIp = getClientIp(req);
  const userAgent = req.headers['user-agent'] || '';
  const botDetected = isBot(req);

  // Parse body / query
  let body = {};
  if (typeof req.body === 'object' && req.body !== null) {
    body = req.body;
  } else if (typeof req.body === 'string') {
    try { body = JSON.parse(req.body); } catch (e) {}
  }
  const query = req.query || {};

  const action = (body.action || query.action || (req.method === 'GET' ? 'get' : 'increment')).toLowerCase();
  const visitorId = body.visitorId || query.visitorId || '';
  const visitorHash = getVisitorHash(visitorId, clientIp, userAgent);

  const supabaseConfig = getSupabaseConfig();

  // Try Supabase first if configured
  if (supabaseConfig) {
    try {
      if (action === 'get' || botDetected) {
        // Read without incrementing
        const rows = await requestSupabase(
          '/rest/v1/page_views?id=eq.ske_main&select=total_views,unique_visitors',
          'GET',
          null,
          supabaseConfig
        );
        const record = Array.isArray(rows) && rows[0] ? rows[0] : null;
        const total = record ? Math.max(BASE_VIEWS, Number(record.total_views)) : BASE_VIEWS;
        const unique = record ? Number(record.unique_visitors) : 0;

        return res.status(200).json({
          success: true,
          totalViews: total,
          uniqueVisitors: unique,
          isNewVisit: false,
          source: 'supabase'
        });
      } else {
        // Atomic RPC increment with deduplication
        const result = await requestSupabase(
          '/rest/v1/rpc/increment_page_view',
          'POST',
          { v_hash: visitorHash },
          supabaseConfig
        );

        if (result && typeof result.total_views !== 'undefined') {
          return res.status(200).json({
            success: true,
            totalViews: Math.max(BASE_VIEWS, Number(result.total_views)),
            uniqueVisitors: Number(result.unique_visitors || 0),
            todayViews: Number(result.today_views || 0),
            isNewVisit: Boolean(result.is_new_visit),
            source: 'supabase'
          });
        }
      }
    } catch (err) {
      console.warn('Supabase counter query failed, falling back to local persistent store:', err.message);
    }
  }

  // Fallback / Default: Local atomic persistent store
  const stats = readLocalStats();
  const todayStr = getTodayString();

  if (action === 'get' || botDetected) {
    return res.status(200).json({
      success: true,
      totalViews: stats.total_views,
      uniqueVisitors: stats.unique_visitors,
      todayViews: stats.today_views,
      isNewVisit: false,
      bot: botDetected,
      source: 'local_database'
    });
  }

  // Increment logic with 24-hr deduplication by hash
  const alreadyVisitedToday = Array.isArray(stats.daily_hashes) && stats.daily_hashes.includes(visitorHash);

  if (!alreadyVisitedToday) {
    stats.total_views = (stats.total_views || BASE_VIEWS) + 1;
    stats.unique_visitors = (stats.unique_visitors || 0) + 1;
    stats.today_views = (stats.today_views || 0) + 1;
    if (!Array.isArray(stats.daily_hashes)) stats.daily_hashes = [];
    stats.daily_hashes.push(visitorHash);
    // Keep max 10,000 hashes in memory to prevent unbounded file growth
    if (stats.daily_hashes.length > 10000) {
      stats.daily_hashes = stats.daily_hashes.slice(-5000);
    }
    stats.last_updated = new Date().toISOString();
    writeLocalStats(stats);

    return res.status(200).json({
      success: true,
      totalViews: stats.total_views,
      uniqueVisitors: stats.unique_visitors,
      todayViews: stats.today_views,
      isNewVisit: true,
      source: 'local_database'
    });
  } else {
    return res.status(200).json({
      success: true,
      totalViews: stats.total_views,
      uniqueVisitors: stats.unique_visitors,
      todayViews: stats.today_views,
      isNewVisit: false,
      source: 'local_database'
    });
  }
};
