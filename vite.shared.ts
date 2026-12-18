import { execSync } from 'node:child_process';

/** First 4 chars of the deployed commit; CI env vars first, then local git, then "dev". */
export function commitShort(): string {
  const env =
    process.env.WORKERS_CI_COMMIT_SHA ||
    process.env.CF_PAGES_COMMIT_SHA ||
    process.env.GITHUB_SHA ||
    process.env.COMMIT_SHA;
  if (env) return env.slice(0, 4);
  try {
    return execSync('git rev-parse HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim()
      .slice(0, 4);
  } catch {
    return 'dev';
  }
}

export function sharedDefine(offline: boolean): Record<string, string> {
  return {
    __COMMIT__: JSON.stringify(commitShort()),
    __OFFLINE__: JSON.stringify(offline),
    __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
  };
}

export const REPO_URL = 'https://github.com/hundredno/open-world-sandbox';
