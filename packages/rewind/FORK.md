# Local compatibility fork

This directory is a local fork of [SiriLee/dsh-rewind](https://github.com/SiriLee/dsh-rewind).

- Upstream version: `0.29.0`
- Upstream commit: `041623da0f8ccfe3f62a28c0ead69927bad9ebc6`
- Upstream license: MIT (see [LICENSE](LICENSE))
- Fork version: `0.29.1-local.0`
- Target DSH: `>=0.4.0-alpha.1 <0.5.0-0`

## Changes from upstream

- Updated `engines.dsh`, DSH peer ranges, and DSH devDependencies to the `0.4.0-alpha.1` line.
- Updated the client `inject` entry from `remote.commands` to the 0.4 service key `remote:commands`.
- Kept the upstream Rust checkpoint-store source and reused the upstream prebuilt native
  addons in `native/prebuilds/` because this machine has no Rust toolchain.
- Added a local-fork notice and local `link:` install instructions to both READMEs.
- Removed the nested `package-lock.json`; the repository root lockfile owns workspace
  dependencies.

## Verification

- `npm run typecheck` passes against DSH `0.4.0-alpha.1` type packages.
- `npm test` passes all 425 upstream tests.
- `npm run build` produces host, client, declaration, and native artifacts.
- `node scripts/verify-host.mjs` passes the host end-to-end checks.
- `npm run verify:prebuilds` verifies all five native platform prebuilds.
