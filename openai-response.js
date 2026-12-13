'use strict';

function safeType(value) {
  return String(value || 'unknown').replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 40) || 'unknown';
}

function responseStructure(response) {
  const output = Array.isArray(response && response.output) ? response.output : [];
  return output.map(item => {
    const entry = item && typeof item === 'object' ? item : {};
    const content = Array.isArray(entry.content) ? entry.content : [];
    const contents = content.map(part => safeType(part && typeof part === 'object' ? part.type : '')).join(',');
    return safeType(entry.type) + (entry.role ? ':' + safeType(entry.role) : '') + '[' + contents + ']';
  }).join('|') || 'none';
}

function extractOpenAiResponseText(response, options = {}) {
  const httpStatus = options && options.httpStatus;
  if (response && typeof response.output_text === 'string' && response.output_text.trim()) return response.output_text.trim();

  const texts = [];
  const output = response && Array.isArray(response.output) ? response.output : [];
  for (const rawItem of output) {
    const item = rawItem && typeof rawItem === 'object' ? rawItem : {};
    if (item.type !== 'message' || item.role !== 'assistant' || !Array.isArray(item.content)) continue;
    for (const rawPart of item.content) {
      const part = rawPart && typeof rawPart === 'object' ? rawPart : {};
      const value = part.text;
      if (!['output_text', 'text'].includes(part.type) || typeof value !== 'string' || !value.trim()) continue;
      texts.push(value.trim());
    }
  }
  if (texts.length) return texts.join('\\n');

  let structure = 'unavailable';
  try { structure = responseStructure(response); } catch { /* diagnostic must never mask the original empty response */ }
  throw new Error(
    'OpenAI response contained no usable assistant text ('+
    'httpStatus='+String(httpStatus ?? 'unknown')+
    ',responseStatus='+safeType(response && response.status)+
    ',outputStructure='+structure+')'
  );
}

module.exports = { extractOpenAiResponseText, responseStructure };
