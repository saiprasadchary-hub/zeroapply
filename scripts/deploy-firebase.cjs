const { spawnSync } = require('node:child_process');
const path = require('node:path');
const rootDir = path.resolve(__dirname, '..');
function run(command, args) {
  const result = spawnSync(command, args, { cwd: rootDir, stdio: 'inherit', shell: process.platform === 'win32' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
const args = process.argv.slice(2);
const onlyIndex = args.indexOf('--only');
const only = onlyIndex >= 0 ? args[onlyIndex + 1] : null;
const scopes = only ? only.split(',') : [];
const deployHosting = !only || scopes.includes('hosting');
const backendScopes = scopes.filter(scope => scope !== 'hosting');
const deployBackend = !only || backendScopes.length > 0;
const backendArgs = [...args];
if (onlyIndex >= 0) backendArgs[onlyIndex + 1] = backendScopes.join(',');
const cli = process.platform === 'win32' ? 'npx.cmd' : 'npx';
try {
  // Deploy hosting to both zero-apply.web.app (APK & primary web URL) and zero-apply-app.web.app mirror.
  if (deployHosting) run(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'build']);
  if (deployBackend) run(cli, ['--yes', 'firebase-tools@15.34.2', 'deploy', ...backendArgs, '--project', 'zero-apply', '--config', 'firebase.json']);
  if (deployHosting) {
    run(cli, ['--yes', 'firebase-tools@15.34.2', 'deploy', '--only', 'hosting', '--project', 'zero-apply', '--config', 'firebase.json', '--non-interactive']);
    run(cli, ['--yes', 'firebase-tools@15.34.2', 'deploy', '--only', 'hosting', '--project', 'zero-apply-app', '--config', 'firebase.hosting.json', '--non-interactive']);
  }
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
