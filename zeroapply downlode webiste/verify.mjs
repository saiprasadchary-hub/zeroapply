import {fileURLToPath} from 'node:url';
import {readFileSync,existsSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
for(const file of ['cosmic-apply-icon.svg','cosmic-apply-icon.png','iridescent-bubble.webp','dark-polish.css','quality-pass.css','hero-features.js','hero-lavender.webp','hero-scene.css','walkthrough-materials.webp','walkthrough-materials.css','benefit-real-materials.webp','city-facades.webp','material-textures.webp','benefits.js','benefits.css','index.html','style.css','kernel.js','mark.js','app.js','agent-demo.js','agent-avatar.png','agent-cursor.png','vendor/gsap.min.js','firebase-config.js','home-atmosphere.js','home-atmosphere.css','releases.json']){if(!existsSync(new URL(`dist/${file}`,import.meta.url)))throw Error(`Missing ${file}`);}
for(const file of ['hero-features.js','benefits.js','kernel.js','mark.js','app.js','agent-demo.js','firebase-config.js','home-atmosphere.js'])execFileSync(process.execPath,['--check',fileURLToPath(new URL(`dist/${file}`,import.meta.url))]);
JSON.parse(readFileSync(new URL('dist/releases.json',import.meta.url)));
console.log('Static site assets, JavaScript syntax, and release configuration verified.');
