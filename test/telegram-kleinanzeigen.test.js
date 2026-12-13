'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {buildKleinanzeigenDrafts}=require('../telegram-bot');
test('Kleinanzeigen generator returns three distinct German local ads',()=>{
  const drafts=buildKleinanzeigenDrafts(42);
  assert.equal(drafts.length,3);
  assert.match(drafts[0],/Küchenmontage & Möbelaufbau/);
  assert.match(drafts[1],/Hausmeisterservice & Kleinreparaturen/);
  assert.match(drafts[2],/Renovierung & Bodenverlegen/);
  for(const zip of ['87435','87437','87439'])assert.ok(drafts.some(x=>x.includes(zip)));
  for(const draft of drafts){
    assert.match(draft,/0176 36336476/);
    assert.match(draft,/WhatsApp/);
    assert.doesNotMatch(draft,/Malerarbeiten/i);
  }
  assert.notEqual(drafts[0],buildKleinanzeigenDrafts(43)[0]);
});
