export function orderFlowEnvironment(parent, live, profile) {
  const env = Object.fromEntries(Object.entries(parent)
    .filter(([key]) => !/^(IMT_|GMT_|ELECTRON_RUN_AS_NODE$)/.test(key)));
  env.IMT_TEST_DATA_DIR = profile;
  if (!live) {
    Object.assign(env, { IMT_UI_FIXTURE: '1', IMT_HYPERLIQUID_UI: '1', IMT_STREAM_UI: '1', IMT_OFFLINE: '1' });
    if (parent.GMT_SYNTHETIC_DIRECTORY === '1') env.GMT_SYNTHETIC_DIRECTORY = '1';
  }
  return env;
}
