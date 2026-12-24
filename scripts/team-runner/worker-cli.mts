// Local one-shot worker. LIVE MODE IS DISABLED, whatever the configuration says.
// Source review HOLD: there is no verified isolation backend (isolation.mts, README.md), so this
// stops before reading the configuration, a credential or the network. The checks a live run will
// have to pass are in live.mts, which is deliberately not imported here.
const [, , configFile, flag] = process.argv;
console.error(!configFile || flag !== '--live-once'
  ? 'Usage: node worker-cli.mts <local-config.json> --live-once [approved-request-uuid]. Live mode is currently disabled.'
  : 'Live activation is disabled pending verified runner isolation and independent review. Nothing was read or run.');
process.exitCode = 2;
export {};
