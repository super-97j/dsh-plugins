import test from 'node:test'
import assert from 'node:assert/strict'
import { turnStartsFromSnapshot } from '../src/client/turn-starts.js'

test('turn starts come from the Chat timeline turn/start events', () => {
  const snapshot = {
    timeline: {
      turnOrder: [1, 2],
      turns: new Map([
        [1, { turn: 1, start: { time: 1000 } }],
        [2, { turn: 2, start: { time: 2500 } }],
      ]),
    },
  }
  assert.deepEqual(turnStartsFromSnapshot(snapshot), new Map([[1, 1000], [2, 2500]]))
})

test('a loaded turn without its turn/start event contributes no start time', () => {
  const snapshot = {
    timeline: {
      turns: new Map([
        [3, { turn: 3 }],
        [4, { turn: 4, start: { time: Number.NaN } }],
        [5, { turn: 5, start: { time: 5000 } }],
      ]),
    },
  }
  assert.deepEqual(turnStartsFromSnapshot(snapshot), new Map([[5, 5000]]))
})

test('an absent or older snapshot shape yields an empty map', () => {
  assert.deepEqual(turnStartsFromSnapshot(null), new Map())
  assert.deepEqual(turnStartsFromSnapshot({ legacy: { turnTimings: [[1, { startTime: 1000 }]] } }), new Map())
})
