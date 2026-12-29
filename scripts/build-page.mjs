// Puts the font and the shared calculator into one self-contained page: web/index.html
import { readFileSync, writeFileSync } from 'node:fs';
const read = (p, enc = 'utf8') => readFileSync(new URL('../' + p, import.meta.url), enc);
const model = read('lib/model.js').replaceAll('export ', '');
writeFileSync(
  new URL('../web/index.html', import.meta.url),
  read('web/template.html').replace('__FONT__', () => read('web/font.woff2', 'base64')).replace('__MODEL__', () => model),
);
