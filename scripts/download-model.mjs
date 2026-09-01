import fs from 'fs';
import path from 'path';
import { Readable } from 'stream';
import { finished } from 'stream/promises';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const targetDir = path.join(__dirname, '..', 'public', 'models', 'qwen2.5-1.5b');

if (!fs.existsSync(targetDir)) {
  fs.mkdirSync(targetDir, { recursive: true });
}

const BASE_URL = 'https://huggingface.co/mlc-ai/Qwen2.5-1.5B-Instruct-q4f32_1-MLC/resolve/main/';

const files = [
  'mlc-chat-config.json',
  'ndarray-cache.json',
  'params_shard_0.bin',
  'tokenizer.json',
  'tokenizer_config.json',
];

async function downloadFile(filename) {
  const dest = path.join(targetDir, filename);
  if (fs.existsSync(dest) && fs.statSync(dest).size > 0) {
    console.log(`✓ ${filename} already exists (${(fs.statSync(dest).size / (1024 * 1024)).toFixed(1)} MB), skipping.`);
    return;
  }

  console.log(`Downloading ${filename}...`);
  const response = await fetch(BASE_URL + filename, { redirect: 'follow' });
  if (!response.ok) {
    throw new Error(`Failed to download ${filename}: HTTP ${response.status}`);
  }

  const fileStream = fs.createWriteStream(dest);
  await finished(Readable.fromWeb(response.body).pipe(fileStream));
  const sizeMB = (fs.statSync(dest).size / (1024 * 1024)).toFixed(1);
  console.log(`✓ ${filename} saved successfully (${sizeMB} MB).`);
}

console.log('--- Downloading Qwen 2.5 1.5B into zeroapply/public/models/qwen2.5-1.5b ---');
for (const file of files) {
  await downloadFile(file);
}
console.log('\n🎉 Model weights successfully downloaded to zeroapply/public/models/qwen2.5-1.5b!');
