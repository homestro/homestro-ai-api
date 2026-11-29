'use strict';

const fs = require('node:fs');

const BLOCKED_SHOPIFY_PRODUCT_IDS = new Set(['16104461336958']);
const BLOCKED_MARKETING_TAGS = new Set(['no-ads', 'banned', 'skip-marketing']);
const LOCAL_STATE_PATH = process.env.HOMESTRO_PRODUCT_STATE_PATH || '/data/homestro-product-state.json';

function numericProductId(value) {
  const raw = String(value || '');
  return raw.startsWith('gid://shopify/Product/') ? raw.split('/').pop() : raw;
}

function localProductState(product, statePath = LOCAL_STATE_PATH) {
  let parsed;
  try { parsed = JSON.parse(fs.readFileSync(statePath, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return null; throw new Error('PRODUCT_LOCAL_STATE_UNREADABLE'); }
  const id = numericProductId(product?.id);
  const records = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.products) ? parsed.products : null;
  let row = records?.find(item => numericProductId(item?.id || item?.product_id) === id);
  if (!row && !records && parsed && typeof parsed === 'object') row = parsed[id] || null;
  if (row?.rejected === true || row?.disabled === true) return 'blocked';
  const status = String(row?.status || '').toLowerCase();
  if (['rejected', 'disabled'].includes(status)) return 'blocked';
  return row ? 'allowed' : null;
}

function isMarketingProductEligible(product, { statePath = LOCAL_STATE_PATH } = {}) {
  if (!product || String(product.status || '').toUpperCase() !== 'ACTIVE') return false;
  if (BLOCKED_SHOPIFY_PRODUCT_IDS.has(numericProductId(product.id))) return false;
  const tags = Array.isArray(product.tags) ? product.tags : String(product.tags || '').split(',');
  if (tags.some(tag => BLOCKED_MARKETING_TAGS.has(String(tag).trim().toLowerCase()))) return false;
  try { return localProductState(product, statePath) !== 'blocked'; }
  catch { return false; }
}

module.exports = { BLOCKED_SHOPIFY_PRODUCT_IDS, BLOCKED_MARKETING_TAGS, isMarketingProductEligible };
