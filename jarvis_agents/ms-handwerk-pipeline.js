'use strict';

const {spawn} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = process.env.MS_HANDWERK_DATA_DIR || path.join(process.env.PILOT_DATA_DIR || '/data', 'ms_handwerk');
const ASSETS_DIR = path.join(ROOT, 'assets', 'ms_handwerk');
const STATE_FILE = path.join(DATA_DIR, 'last-cycle.json');
const PUBLISH_FILE = path.join(DATA_DIR, 'publish-state.json');
let busy = false;
let timer = null;
let lastResult = null;

function readState() {
  try { lastResult = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); return lastResult; }
  catch { return lastResult; }
}
function readPublishState() {
  try { return JSON.parse(fs.readFileSync(PUBLISH_FILE, 'utf8')); } catch { return {}; }
}
function writePublishState(state) {
  fs.mkdirSync(DATA_DIR, {recursive: true});
  const temp = `${PUBLISH_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(state, null, 2));
  fs.renameSync(temp, PUBLISH_FILE);
}
async function deliverReadyToPost(result) {
  const token = String(process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const chatId = String(process.env.TELEGRAM_CHAT_ID || '').trim();
  if (!token || !chatId) return {readyToPost: false, skipped: !token ? 'TELEGRAM_BOT_TOKEN_REQUIRED' : 'TELEGRAM_CHAT_ID_REQUIRED'};
  const videoFile = String(result.videoFile || '');
  if (!videoFile || !fs.existsSync(videoFile)) return {readyToPost: false, skipped: 'VIDEO_ASSET_MISSING'};
  const imageFile = path.join(DATA_DIR, `ms-handwerk-${result.bundle.date}-telegram-preview.jpg`);
  const ffmpeg = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-ss', '3', '-i', videoFile, '-frames:v', '1', '-q:v', '3', imageFile], {stdio: 'ignore'});
  const renderCode = await new Promise(resolve => {
    ffmpeg.once('error', () => resolve(-1));
    ffmpeg.once('close', resolve);
  });
  if (renderCode !== 0 || !fs.existsSync(imageFile)) return {readyToPost: false, skipped: 'TELEGRAM_PREVIEW_IMAGE_FAILED'};
  const publicPreviewFile = path.join(DATA_DIR, 'ms-handwerk-latest.jpg');
  fs.copyFileSync(imageFile, publicPreviewFile);
  const caption = [
    'HOTOVÝ NÁVRH K PUBLIKACI · MS HANDWERK & SERVICE',
    '',
    result.bundle.video.caption,
    '',
    'Stav: připraveno ke kontrole a ruční publikaci.',
    'Nic nebylo automaticky zveřejněno. Placená reklama: 0 €.'
  ].join('\n').slice(0, 1024);
  const form = new FormData();
  form.append('chat_id', chatId);
  form.append('photo', new Blob([fs.readFileSync(imageFile)], {type: 'image/jpeg'}), path.basename(imageFile));
  form.append('caption', caption);
  const response = await fetch(`https://api.telegram.org/bot${token}/sendPhoto`, {
    method: 'POST', body: form, redirect: 'error', signal: AbortSignal.timeout(30000)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.ok !== true || !data.result?.message_id) throw new Error('TELEGRAM_READY_DRAFT_DELIVERY_FAILED');
  return {readyToPost: true, published: false, channel: 'telegram', messageId: data.result.message_id,
    imageFile, deliveredAt: new Date().toISOString()};
}

function generate({force = false, render = true} = {}) {
  if (busy) return Promise.resolve({ok: false, status: 'busy', reason: 'CYCLE_ALREADY_RUNNING'});
  busy = true;
  fs.mkdirSync(DATA_DIR, {recursive: true});
  return new Promise(resolve => {
    const args = [path.join(ROOT, 'ms_handwerk_pipeline.py'), '--output-dir', DATA_DIR, '--assets-dir', ASSETS_DIR];
    if (!render) args.push('--no-render');
    const child = spawn('python3', args, {cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore']});
    let stdout = '';
    child.stdout.on('data', chunk => { stdout += chunk.toString(); if (stdout.length > 2_000_000) child.kill('SIGKILL'); });
    child.on('error', () => finish({ok: false, status: 'failed', reason: 'PYTHON3_UNAVAILABLE'}));
    child.on('close', async code => {
      if (code !== 0) return finish({ok: false, status: 'failed', reason: 'LOCAL_GENERATION_FAILED'});
      try {
        const generated = JSON.parse(stdout.trim());
        const result = {...generated, forceRequested: force, cycleStatus: 'generated_not_published'};
        if (render) result.readyToPost = await deliverReadyToPost(result).catch(error => ({readyToPost: false, published: false, skipped: String(error.message || 'TELEGRAM_DELIVERY_FAILED').slice(0, 100)}));
        result.cycleStatus = result.readyToPost?.readyToPost === true ? 'ready_to_post' : 'generated_not_published';
        fs.writeFileSync(STATE_FILE, JSON.stringify(result, null, 2));
        lastResult = result;
        finish(result);
      } catch { finish({ok: false, status: 'failed', reason: 'GENERATION_RESULT_INVALID'}); }
    });
    function finish(result) { busy = false; resolve(result); }
  });
}

function dailyEnabled(env = process.env) { return String(env.MS_HANDWERK_PIPELINE_ENABLED || '').toLowerCase() === 'true'; }
function isDue(now = new Date()) {
  const prior = readState();
  const today = new Intl.DateTimeFormat('en-CA', {timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit'}).format(now);
  return prior?.bundle?.date !== today;
}
async function deliverExistingCycle() {
  if (busy) return {ok: false, status: 'busy', reason: 'CYCLE_ALREADY_RUNNING'};
  const existing = readState();
  if (!existing) return {readyToPost: false, skipped: 'EXISTING_CYCLE_NOT_FOUND'};
  if (existing.readyToPost?.readyToPost === true) {
    return {readyToPost: true, skipped: 'ALREADY_DELIVERED', messageId: existing.readyToPost.messageId || null};
  }
  if (!existing.videoFile || !existing.bundle?.video?.caption || !existing.bundle?.date) {
    return {readyToPost: false, skipped: 'EXISTING_CYCLE_ASSET_OR_CAPTION_MISSING'};
  }
  busy = true;
  try {
    const delivery = await deliverReadyToPost(existing);
    const updated = {...existing, readyToPost: delivery,
      cycleStatus: delivery.readyToPost === true ? 'ready_to_post' : 'generated_not_published'};
    fs.mkdirSync(DATA_DIR, {recursive: true});
    const temp = `${STATE_FILE}.${process.pid}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(updated, null, 2));
    fs.renameSync(temp, STATE_FILE);
    lastResult = updated;
    return updated;
  } finally {
    busy = false;
  }
}
async function runIfDue() {
  if (!dailyEnabled()) return {skipped: 'PIPELINE_DISABLED'};
  if (!isDue()) {
    const prior = readState();
    if (prior && prior.readyToPost?.readyToPost !== true) return deliverExistingCycle();
    return {skipped: 'ALREADY_RAN_TODAY'};
  }
  return generate({render: true});
}
function registerAssetRoute(app) {
  app.get('/public/ms-handwerk-latest.jpg', (req, res) => {
    const file = path.join(DATA_DIR, 'ms-handwerk-latest.jpg');
    if (!fs.existsSync(file)) return res.sendStatus(404);
    res.type('image/jpeg').set('Cache-Control', 'public, max-age=300').sendFile(file);
  });
  app.get('/ms-handwerk-assets/:filename', (req, res) => {
    const name = String(req.params.filename || '');
    if (!/^ms-handwerk-\d{4}-\d{2}-\d{2}-[a-f0-9]+\.mp4$/.test(name)) return res.sendStatus(404);
    const file = path.join(DATA_DIR, name);
    if (!fs.existsSync(file)) return res.sendStatus(404);
    res.type('video/mp4').set('Cache-Control', 'public, max-age=86400, immutable').sendFile(file);
  });
}
function startDailyScheduler({runOnBoot = true, app} = {}) {
  if (timer || !dailyEnabled()) return false;
  if (app) registerAssetRoute(app);
  if (runOnBoot) { const startup = setTimeout(() => runIfDue().catch(() => {}), 30_000); startup.unref?.(); }
  timer = setInterval(() => runIfDue().catch(() => {}), 60_000);
  timer.unref?.();
  return true;
}
function stopDailyScheduler() { if (timer) clearInterval(timer); timer = null; }
function status(env = process.env) {
  const missing = [];
  if (!env.TELEGRAM_BOT_TOKEN) missing.push('TELEGRAM_BOT_TOKEN_REQUIRED');
  if (!env.TELEGRAM_CHAT_ID) missing.push('TELEGRAM_CHAT_ID_REQUIRED');
  return {enabled: dailyEnabled(env), dailySchedule: 'once_per_local_calendar_day', timeZone: 'Europe/Berlin', running: busy,
    lastCycle: readState(), social: {deliveryChannel: 'telegram', readyToPostEnabled: true,
      telegramBotConfigured: Boolean(env.TELEGRAM_BOT_TOKEN), telegramChatConfigured: Boolean(env.TELEGRAM_CHAT_ID),
      publishingImplemented: false, externalPublishingEnabled: false, blockers: missing, lastPublishState: readPublishState()},
    paidAdsEnabled: String(env.PAID_ADS_ENABLED || '').toLowerCase() === 'true', adSpendEUR: 0};
}

module.exports = {generate, runIfDue, deliverExistingCycle, startDailyScheduler, stopDailyScheduler, registerAssetRoute, status, DATA_DIR};
