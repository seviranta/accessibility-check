# Seviranta accessibility check

Checks a deployment of your site against WCAG 2.1 and 2.2 AA rules with Seviranta's automated scanner, and writes a summary a project manager can read. In gate mode it fails the build on new issues compared with your main branch, so old issues do not block every pull request.

Automated checks find part of the accessibility issues, not all of them. A run without findings is not a statement of conformance; manual review (keyboard, screen reader, content) is still needed.

## Quick start

1. Create an API key for CI in the Seviranta dashboard (permissions `scan.run` and `report.read`, bound to your site).
2. Add it as a repository secret named `SEVIRANTA_API_KEY` (Settings > Secrets and variables > Actions).
3. Add a workflow, for example `.github/workflows/accessibility.yml`:

```yaml
name: Accessibility
on:
  pull_request:

permissions:
  contents: read

concurrency:
  group: accessibility-${{ github.event.pull_request.number || github.ref }}
  cancel-in-progress: true

jobs:
  check:
    runs-on: ubuntu-latest
    timeout-minutes: 20
    steps:
      - uses: seviranta/accessibility-check@<full-commit-sha> # v1.0.0
        with:
          api-key: ${{ secrets.SEVIRANTA_API_KEY }}
          url: https://pr-${{ github.event.pull_request.number }}.staging.example.com
          paths: |
            /
            /pricing
            /contact
          mode: gate
```

Replace `<full-commit-sha>` with the full commit SHA of the latest release, which you find on the [Releases](https://github.com/seviranta/accessibility-check/releases) page. The workflow that the Seviranta dashboard shows under a new CI key has it filled in already.

The step needs no other permissions than `contents: read`. `concurrency` with `cancel-in-progress` stops the check of an older commit when you push again; the scan is cancelled on Seviranta's side too. Keep the job's `timeout-minutes` a few minutes above the input `timeout-minutes` (default 15), so the action can cancel the scan itself.

## Examples

### a. Pull request against a known preview address

The quick start above. Use the same `paths` on every run: issues are compared per page.

### b. Vercel previews via `deployment_status`

Vercel reports each deployment to GitHub. Check it when it has succeeded:

```yaml
on:
  deployment_status:

permissions:
  contents: read

concurrency:
  group: accessibility-${{ github.event.deployment.environment }}-${{ github.event.deployment.ref }}
  cancel-in-progress: true

jobs:
  check:
    if: github.event.deployment_status.state == 'success'
    runs-on: ubuntu-latest
    timeout-minutes: 20
    steps:
      - uses: seviranta/accessibility-check@<full-commit-sha> # v1.0.0
        with:
          api-key: ${{ secrets.SEVIRANTA_API_KEY }}
          url: ${{ github.event.deployment_status.environment_url || github.event.deployment_status.target_url }}
          paths: |
            /
            /pricing
          mode: gate
          vercel-bypass-secret: ${{ secrets.VERCEL_AUTOMATION_BYPASS_SECRET }}
```

### c. Vercel `repository_dispatch` (`vercel.deployment.success`)

Vercel can send a `repository_dispatch` event when a deployment is ready. The address is in `client_payload.url`; the expression below adds `https://` in case it is missing.

```yaml
on:
  repository_dispatch:
    types: [vercel.deployment.success]

permissions:
  contents: read

jobs:
  check:
    runs-on: ubuntu-latest
    timeout-minutes: 20
    steps:
      - uses: seviranta/accessibility-check@<full-commit-sha> # v1.0.0
        with:
          api-key: ${{ secrets.SEVIRANTA_API_KEY }}
          url: ${{ startsWith(github.event.client_payload.url, 'https://') && github.event.client_payload.url || format('https://{0}', github.event.client_payload.url) }}
          paths: |
            /
            /pricing
          mode: gate
          base-branch: main
```

On `repository_dispatch`, GitHub reports the default branch as the ref, whatever was deployed. The action therefore takes the branch and commit from the Vercel payload (`client_payload.git`) and never records a preview under your main branch's name.

### d. Push to main: record the baseline

Gate mode compares with the latest check of the base branch. Check production (or your main preview) on every push to main, with the same paths:

```yaml
on:
  push:
    branches: [main]

permissions:
  contents: read

concurrency:
  group: accessibility-main
  cancel-in-progress: true

jobs:
  check:
    runs-on: ubuntu-latest
    timeout-minutes: 20
    steps:
      - uses: seviranta/accessibility-check@<full-commit-sha> # v1.0.0
        with:
          api-key: ${{ secrets.SEVIRANTA_API_KEY }}
          url: https://www.example.com
          paths: |
            /
            /pricing
            /contact
```

The first run on main has nothing to compare with: it reports every issue and becomes the baseline. Later runs compare against it.

## Protected previews

- **Vercel Deployment Protection:** set `vercel-bypass-secret` to the value of "Protection Bypass for Automation" (Vercel project settings > Deployment Protection). Keep it in a GitHub secret: it opens every preview of the project to whoever has it. Seviranta sends it only to the host of the address you check (not to other hosts, also not after a redirect), keeps it encrypted while the scan waits, and deletes it when the scan ends.
- **Basic Auth:** set `basic-auth-user` and `basic-auth-password` (from secrets).

Both only work with an `https://` address. The action masks the API key, the bypass secret and the password in the log before it prints anything else.

## Pull requests from forks and Dependabot

GitHub does not pass secrets to workflows on pull requests from forks, nor to Dependabot runs. Then `api-key` is empty, and the action skips the check with a notice (outcome `skipped`, the step passes) instead of failing. To check Dependabot pull requests too, add `SEVIRANTA_API_KEY` as a Dependabot secret. An empty key on any other run fails the step with the exact fix.

## Pinning

Pin the action to a full commit SHA, with the version as a comment, and let Dependabot or Renovate update it:

```yaml
- uses: seviranta/accessibility-check@<full-commit-sha> # v1.0.0
```

A tag like `@v1` is easier but can move; a SHA cannot.

## Results, exit codes and outcomes

The first line of the log and of the job summary says in plain words what was found, for example "3 new serious issues on 2 pages". Below it: counts per severity (all, new, fixed), the top issues with the WCAG criterion (for example 1.4.3) and a link to how to fix it, the pages that could not be checked and why, and the scan id.

| Step result | Exit | Outcome | When |
|---|---|---|---|
| Passes | 0 | `passed` | No issues found on the pages checked. |
| Passes | 0 | `issues` | Issues found in report mode, on the free plan, or in gate mode without new issues at or above `fail-on`. |
| Passes with a warning | 0 | `error` or `inconclusive` | The check could not run because of a problem on Seviranta's side or a temporary problem. This is not a verdict on your site. Set `fail-on-service-error: true` to fail instead. |
| Passes | 0 | `skipped` | Fork pull request or Dependabot run without secrets. |
| Fails | 1 | `error` or `inconclusive` | The check could not run with this setup: key missing, invalid or expired, a missing permission, a site the key does not cover, a plan limit, invalid input, or a preview behind a password. The log says the exact fix. |
| Fails | 1 | `cancelled` | The check did not finish within `timeout-minutes`, or the job was cancelled. The scan is cancelled too. |
| Fails | 2 | `issues` | Gate mode: new issues at or above `fail-on` compared with the baseline. |

Gate mode only fails when there was something to compare with. Without a baseline (the first run, no check of the base branch yet, different pages) or after a scanner update on Seviranta's side, the run reports and passes.

## Free and paid plans

- **Free:** 1 site, up to 5 pages per check, 10 checks per day, one check at a time. Report only: every issue is shown, nothing is compared, and findings never fail the build, also in gate mode.
- **Paid plans:** gate mode can fail the build on new issues; results are compared with the base branch so only new issues count; up to 25 pages per check and 50 checks per site per day.

See https://seviranta.com/en/pricing.

## Inputs

| Input | Default | Description |
|---|---|---|
| `api-key` | (required) | Seviranta API key, from a secret. |
| `url` | (required) | Address of the deployment. Without `paths` this exact page is checked. |
| `paths` | | Pages to check, one per line or comma separated. `url` then names the site only. |
| `mode` | `report` | `report` or `gate`. |
| `fail-on` | `serious` | `critical`, `serious`, `moderate` or `minor`. |
| `fail-on-unknown` | `false` | In gate mode, also fail on issues on pages the baseline never checked. |
| `base-branch` | PR base, else default branch | Branch whose latest check is the baseline. |
| `locale` | `en-US` | Language the browser asks for. |
| `timeout-minutes` | `15` | Stop waiting and cancel the scan after this many minutes. |
| `fail-on-service-error` | `false` | Fail when the check cannot run on Seviranta's side. |
| `vercel-bypass-secret` | | Vercel Protection Bypass for Automation secret. |
| `basic-auth-user` | | Basic Auth user name. |
| `basic-auth-password` | | Basic Auth password. |
| `api-url` | | Seviranta API address, for testing. |

## Outputs

| Output | Description |
|---|---|
| `scan-id` | Id of the scan. |
| `outcome` | `passed`, `issues`, `inconclusive`, `error`, `cancelled` or `skipped`. |
| `new-issues` | New issues compared with the baseline; empty when nothing was compared. |
| `total-issues` | All issues found; empty without a result. |
| `report-url` | Link to the full report; empty until available. |

## License

MIT, copyright 1Star BV. Seviranta is a trade name of 1Star BV.
