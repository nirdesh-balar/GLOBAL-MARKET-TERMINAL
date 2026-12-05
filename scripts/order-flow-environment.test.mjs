import assert from 'node:assert/strict';
import test from 'node:test';
import { orderFlowEnvironment } from './order-flow-environment.mjs';

const profile = '/disposable/profile';
const parent = { PATH: '/bin', IMT_TEST_DATA_DIR: '/other', IMT_UI_FIXTURE: 'wrong',
  GMT_OFFICIAL_TEST_DIRECTORY: '/other', GMT_EXTRA: 'wrong', IMT_EXTRA: 'wrong', ELECTRON_RUN_AS_NODE: '1' };
const clean = { PATH: '/bin', IMT_TEST_DATA_DIR: profile };
const fixture = { ...clean, IMT_UI_FIXTURE: '1', IMT_HYPERLIQUID_UI: '1', IMT_STREAM_UI: '1', IMT_OFFLINE: '1' };

test('fixture forwards only the explicit synthetic-directory opt-in', () => {
  assert.deepEqual(orderFlowEnvironment({ ...parent, GMT_SYNTHETIC_DIRECTORY: '1' }, false, profile),
    { ...fixture, GMT_SYNTHETIC_DIRECTORY: '1' });
  assert.deepEqual(orderFlowEnvironment(parent, false, profile), fixture);
  assert.deepEqual(orderFlowEnvironment({ ...parent, GMT_SYNTHETIC_DIRECTORY: 'true' }, false, profile), fixture);
});

test('live launch discards inherited fixture and test overrides', () => {
  assert.deepEqual(orderFlowEnvironment({ ...parent, GMT_SYNTHETIC_DIRECTORY: '1' }, true, profile), clean);
});
