// Configura el envío de correos (códigos de recuperación de contraseña) con una cuenta de Gmail.
// Uso: npm run configurar-correo
// Pide el correo y la contraseña de aplicación, los guarda en .env (servidor local)
// y, si se desea, también como secretos del Worker de Cloudflare. La contraseña no se muestra en pantalla.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENV_FILE = path.join(ROOT, '.env');

const ask = (question, { hidden = false } = {}) => new Promise((resolve) => {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  if (hidden) {
    rl._writeToOutput = (s) => { if (s.includes(question)) rl.output.write(s); else if (!/[\r\n]/.test(s)) rl.output.write('*'); };
  }
  rl.question(question, (answer) => { rl.close(); if (hidden) process.stdout.write('\n'); resolve(answer.trim()); });
});

// Guarda las variables en .env sin tocar las demás líneas que ya tenga el archivo.
const saveEnv = (values) => {
  const lines = fs.existsSync(ENV_FILE) ? fs.readFileSync(ENV_FILE, 'utf8').split(/\r?\n/) : [];
  const kept = lines.filter((l) => !Object.keys(values).some((k) => new RegExp(`^\\s*${k}\\s*=`).test(l)));
  while (kept.length && kept[kept.length - 1] === '') kept.pop();
  const out = [...kept, ...Object.entries(values).map(([k, v]) => `${k}=${v}`), ''];
  fs.writeFileSync(ENV_FILE, out.join('\n'));
};

const putSecret = (name, value) => new Promise((resolve) => {
  const p = spawn('npx', ['wrangler', 'secret', 'put', name], { cwd: ROOT, shell: true, stdio: ['pipe', 'inherit', 'inherit'] });
  p.stdin.end(value);
  p.on('close', (code) => resolve(code === 0));
});

console.log('\nConfigurar el envío de correos del Herbario SURCO (Gmail)\n');
console.log('Necesita una CONTRASEÑA DE APLICACIÓN de Google (16 letras), no la contraseña normal del correo.');
console.log('Se crea en https://myaccount.google.com/apppasswords (requiere verificación en dos pasos).\n');

let email = '';
while (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) email = await ask('Correo que enviará los códigos: ');
let pass = '';
while (pass.length < 8) pass = (await ask('Contraseña de aplicación (no se muestra): ', { hidden: true })).replace(/\s+/g, '');
const name = (await ask('Nombre del remitente [Herbario SURCO]: ')) || 'Herbario SURCO';

const values = { SMTP_HOST: 'smtp.gmail.com', SMTP_PORT: '465', SMTP_USER: email, SMTP_PASS: pass, SMTP_FROM: `${name} <${email}>` };
saveEnv(values);
console.log('\n✔ Guardado en .env. Reinicie «npm run dev» para que el servidor local lo use.');

const cf = (await ask('\n¿Configurarlo también en Cloudflare (sitio en línea)? (s/n): ')).toLowerCase();
if (cf.startsWith('s')) {
  let ok = true;
  for (const [k, v] of Object.entries(values)) {
    console.log(`\nGuardando ${k} en Cloudflare…`);
    ok = (await putSecret(k, v)) && ok;
  }
  console.log(ok ? '\n✔ Listo en Cloudflare. Ya puede probar «¿Olvidó su contraseña?» en el sitio en línea.'
    : '\n✖ Algún valor no se pudo guardar en Cloudflare. Revise que haya iniciado sesión con «npx wrangler login» y vuelva a ejecutar este asistente.');
}
console.log('');
