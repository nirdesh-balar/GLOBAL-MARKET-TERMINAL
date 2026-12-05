// Gate B only. Never stage official response bodies in the checkout.
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';

const files = [
  ['MAINBOARD', 'EQUITY_L.csv', 'https://nsearchives.nseindia.com/content/equities/EQUITY_L.csv'],
  ['SME', 'SME_EQUITY_L.csv', 'https://nsearchives.nseindia.com/emerge/corporates/content/SME_EQUITY_L.csv'],
];
const limit = 5_000_000;
const permittedHeaders = new Set(['SYMBOL','NAMEOFCOMPANY','COMPANYNAME','SERIES','ISINNUMBER','ISIN',
  'DATEOFLISTING','PAIDUPVALUE','MARKETLOT','FACEVALUE']);

function safeSample(data) {
  const prefix = data.toString('utf8', 0, 500).trimStart();
  if (!prefix) return '[empty]';
  if (prefix.startsWith('<')) {
    const tags = prefix.match(/<!doctype\s+html|<\/?(?:html|head|title|body|h1|p)\b/gi) || [];
    return tags.slice(0, 5).map(t => t + '>').join(' ') || '[markup]';
  }
  if (/^[[{]/.test(prefix)) return '[JSON-like response]';
  return prefix.split(/[\r\n]/,1)[0].split(',').slice(0,12).map(h => {
    const normal = h.toUpperCase().replace(/[^A-Z0-9]/g,'');
    return permittedHeaders.has(normal) ? normal : '[redacted]';
  }).join(',');
}

async function download(board, filename, url) {
  const info = {filename, requested_at:new Date().toISOString(), status:null, final_url:null, content_type:null,
    bytes_read:0, sha256:null, sample:null, failure:null, complete:false};
  const chunks = [];
  const hash = createHash('sha256');
  try {
    const response = await fetch(url, {headers:{'User-Agent':'GlobalMarketTerminal/1.0 personal-analysis'},
      signal:AbortSignal.timeout(25000), redirect:'manual'});
    info.status = response.status;
    info.final_url = response.url.split(/[?#]/)[0];
    info.content_type = (response.headers.get('content-type') || '').split(';')[0].trim();
    if (!/^[a-z\d.+-]+\/[a-z\d.+-]+$/i.test(info.content_type)) info.content_type = '[unspecified]';
    if (Number(response.headers.get('content-length') || 0) > limit) {
      await response.body?.cancel();
      throw Error('Declared length exceeds 5000000 bytes');
    }
    for await (const chunk of response.body || []) {
      if (info.bytes_read + chunk.length > limit) throw Error('Stream exceeds 5000000 bytes');
      info.bytes_read += chunk.length;
      chunks.push(chunk);
      hash.update(chunk);
    }
    info.complete = true;
    const data = Buffer.concat(chunks);
    if (!response.ok) throw Error('Official endpoint HTTP ' + response.status);
    // Gate B uses the same independent oracle as the catalogue/universe integration tests.
    const result = spawnSync('python3', ['-B','backend/tests/directory_reference.py',board], {input:data,encoding:'utf8'});
    if (result.status !== 0) throw Error(result.stdout.trim() || 'Directory oracle failed to execute');
    info.unique_records = Number(result.stdout.trim());
    return data;
  } catch (error) {
    info.failure = error.message;
    throw error;
  } finally {
    if (info.status !== null) {
      info.sha256 = hash.digest('hex');  // Prefix hash only when complete is false.
      info.sample = safeSample(Buffer.concat(chunks));
    }
    console.log(JSON.stringify(info));
  }
}

if (process.env.GMT_SYNTHETIC_DIRECTORY) throw Error('Official fetch cannot run in synthetic mode');
const directory = process.env.GMT_OFFICIAL_TEST_DIRECTORY;
const temp = resolve(process.env.RUNNER_TEMP || tmpdir());
if (!directory || !isAbsolute(directory) || !relative(temp,directory) ||
    relative(temp,directory).startsWith('..') || !relative(process.cwd(),directory).startsWith('..')) {
  throw Error('Gate B requires a fresh temporary input directory outside the checkout');
}
const validated = [];
for (const [board, name, url] of files) validated.push([name, await download(board, name, url)]);
await mkdir(directory,{mode:0o700});
for (const [name, data] of validated) await writeFile(join(directory,name),data);
