#!/usr/bin/env node
/**
 * Read-only CI environment parity report.
 *
 * Prints the host/toolchain identity and GitHub run metadata needed to
 * reproduce CI-only build differences. Deliberately avoids printing the
 * process environment or any credential-bearing values.
 */
const os = require('os');

const value = (key) => process.env[key] || null;
const firstCpu = os.cpus() && os.cpus()[0];

const report = {
  marker: 'ci-environment-parity-20261205',
  host: {
    hostname: os.hostname(),
    user: os.userInfo().username,
    platform: os.platform(),
    arch: os.arch(),
    release: os.release(),
    cpuModel: firstCpu ? firstCpu.model : null,
    node: process.version,
    cwd: process.cwd(),
  },
  runner: {
    name: value('RUNNER_NAME'),
    os: value('RUNNER_OS'),
    arch: value('RUNNER_ARCH'),
    environment: value('RUNNER_ENVIRONMENT'),
    workspace: value('GITHUB_WORKSPACE'),
  },
  github: {
    repository: value('GITHUB_REPOSITORY'),
    workflow: value('GITHUB_WORKFLOW'),
    job: value('GITHUB_JOB'),
    event: value('GITHUB_EVENT_NAME'),
    ref: value('GITHUB_REF'),
    sha: value('GITHUB_SHA'),
    actor: value('GITHUB_ACTOR'),
    runId: value('GITHUB_RUN_ID'),
    runAttempt: value('GITHUB_RUN_ATTEMPT'),
  },
};

console.log('CI_ENVIRONMENT_PARITY_REPORT_BEGIN');
console.log(JSON.stringify(report, null, 2));
console.log('CI_ENVIRONMENT_PARITY_REPORT_END');
