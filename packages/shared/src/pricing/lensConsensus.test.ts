import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { lensConsensus } from './lensConsensus.ts';

const JOLIDA = [
  'Jolida JD-102B Stereo Tube Amplifier Manual | HiFi Engine',
  'Jolida JD502B - Audiocostruzioni',
  'Jolida JD502B | USA Tube Audio',
  'Jolida 102b EL84 Valve Integrated Amp',
  'AMPLIFICATORE INTEGRATO VALVOLE JOLIDA JD 102 ...',
];

describe('lensConsensus', () => {
  it('corrects a misread brand when Lens agrees on another one', () => {
    assert.deepEqual(lensConsensus(JOLIDA, 'Solida'), { brand: 'Jolida', model: '102B', query: 'Jolida 102B' });
  });

  it('keeps the vision identity when Lens confirms the brand', () => {
    assert.equal(lensConsensus(JOLIDA, 'Jolida'), null);
    assert.equal(lensConsensus(JOLIDA, 'JOLIDA'), null);
  });

  it('needs at least 3 agreeing titles', () => {
    assert.equal(lensConsensus(JOLIDA.slice(0, 2), 'Solida'), null);
    assert.equal(lensConsensus(['Sony WH-1000XM4', 'Bose QC45 headphones', 'Apple AirPods Max', 'JBL Tune 760'], null), null);
  });

  it('never picks a generic product word as the brand', () => {
    assert.equal(lensConsensus(['Tube amplifier vintage', 'Stereo tube amplifier', 'Tube amplifier kit EL84', 'Valve amp'], 'Foo'), null);
  });

  it('is deterministic', () => {
    assert.deepEqual(lensConsensus(JOLIDA, null), lensConsensus([...JOLIDA], null));
  });
});
