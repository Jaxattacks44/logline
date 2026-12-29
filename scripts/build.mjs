import { cpSync, rmSync, readFileSync, writeFileSync } from 'node:fs';

const NAMES = ['VITE_SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY', 'VITE_VAPID_PUBLIC_KEY'];
const env = Object.fromEntries(NAMES.map((n) => [n, (process.env[n] || '').trim()]));

rmSync('dist', { recursive: true, force: true });
cpSync('public', 'dist', { recursive: true });
const file = 'dist/js/env.js';
const source = readFileSync(file, 'utf8');
if (!source.includes('import.meta.env ?? {}')) throw new Error('env.js placeholder not found');
writeFileSync(file, source.replace('import.meta.env ?? {}', () => JSON.stringify(env)));

for (const n of NAMES) if (!env[n]) console.warn(`Note: ${n} is not set.`);
