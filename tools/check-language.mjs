import assert from 'node:assert/strict';
import { createServer } from 'vite';

const vite = await createServer({ server: { middlewareMode: true, watch: null }, appType: 'custom' });
try {
  const [{ english }, { SPECIES }, { LURES }, { ACHIEVEMENTS }] = await Promise.all([
    'ui/language', 'fishing/species', 'fishing/lures', 'game/achievements'
  ].map(path => vite.ssrLoadModule('/src/' + path + '.ts')));
  function check(text) {
    const translated = english(text);
    assert.ok(translated.trim() && !/[一-龥]/.test(translated), text + ' → ' + translated);
  }
  for (const s of SPECIES) {
    [s.name, s.family, s.order, s.habit, s.feature, s.distribution, s.use, s.rarity,
      ...s.traits, s.name + '（' + s.alias.split('、')[0] + '）'].forEach(check);
  }
  for (const bait of LURES) [bait.name, bait.note, bait.tier].forEach(check);
  for (const award of ACHIEVEMENTS) [award.name, award.desc].forEach(check);
  assert.equal(new Set(SPECIES.map(s => english(s.name))).size, SPECIES.length);
  console.log('EN coverage:', SPECIES.length, 'fish,', LURES.length, 'baits,', ACHIEVEMENTS.length, 'awards');
} finally {
  await vite.close();
}
