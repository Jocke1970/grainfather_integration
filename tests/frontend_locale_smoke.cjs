// Check locale completeness in older Grainfather dashboard cards.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

for (const [file, identifier] of [
  ['grainfather-fermentation-device-card.js', 'CARD_I18N'],
  ['grainfather-brew-session-card-v3.js', 'CARD_I18N'],
  ['grainfather-on-tap-card.js', 'I18N'],
]) {
  const full = path.resolve(__dirname, '../custom_components/grainfather/www', file);
  const source = fs.readFileSync(full, 'utf8');
  const start = source.indexOf(`const ${identifier} = {`);
  assert.ok(start >= 0, `Missing ${identifier} in ${file}`);
  const end = source.indexOf('\n};', start);
  assert.ok(end > start, `Missing locale object end in ${file}`);
  const objectSource = source.slice(start + `const ${identifier} = `.length, end + 2);
  const locales = vm.runInNewContext(`(${objectSource})`);
  const expected = Object.keys(locales.en).sort().join(',');
  for (const language of ['en', 'sv', 'pl', 'de']) {
    assert.ok(locales[language], `Missing ${language} in ${file}`);
    assert.equal(Object.keys(locales[language]).sort().join(','), expected,
      `Missing or extra ${language} keys in ${file}`);
    assert.ok(Object.values(locales[language]).every((text) =>
      typeof text === 'string' && text.trim()),
    `Empty translation in ${file} for ${language}`);
  }
}
console.log('Grainfather legacy-card locales: en, sv, pl, de complete');
