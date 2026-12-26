# deploy/

- `compose.yml` – the Portainer stack (named volumes). Setup:
  [docs/DEPLOYMENT.md](../docs/DEPLOYMENT.md#4-portainer-stack).
- This file – how a release is made, which image tags exist and how to
  roll back.

## Releases

```
push to main ──► GitHub Actions ──► tests ──► image ──► ghcr.io/wolfsimonsw/outdoor-days-diary:latest + :sha-…

new version in backend/package.json ──► also :1.2.3 and :1.2,
                                         and the workflow creates git tag v1.2.3
```

- **One version number:** `"version"` in `backend/package.json` and the
  two entries at the top of `backend/package-lock.json`. Bump the patch
  with every commit that changes the app or the image; docs-only commits
  keep it (and don't build at all).
- **Releases are automatic:** the first push to `main` with a new version
  publishes the image as `:1.2.3` and `:1.2` too and creates the git tag
  `v1.2.3` (workflow `.github/workflows/image.yml`, job `image`, step "Tag
  the release" – hence `contents: write`). A later commit that keeps the
  version gets only `:latest` and `:sha-…`, so a released version's image
  is never overwritten. Don't tag by hand; pushing a `v*` tag still works
  (e.g. for an old commit), but the workflow refuses one that doesn't match
  package.json.
- **What is live:** the app's footer shows the version, and `GET /health`
  returns `{"ok":true,"version":"1.2.3","revision":"<git sha>"}`.

## Shipping a change

1. Commit with the version bumped and push to `main`.
2. Watch the repo's **Actions** until both jobs (`test`, `image`) are green.
3. Redeploy – deploying is always manual:
   - plain Docker Compose: `docker compose up -d` (pulls `:latest`);
   - Portainer: the stack's **Pull and redeploy** with **Re-pull image** on.
4. Check the version in the footer or at `/health`.

## Image tags

| Tag | Made by | Use |
|---|---|---|
| `:latest` | every build on `main` | the normal setting |
| `:sha-1a2b3c4` | every build | pin or roll back to an exact commit |
| `:1.2.3`, `:1.2` | a new version on `main` (tag `v1.2.3`) | releases you want to keep |

The package is public, like the repo: pulling needs no login.

## Rolling back

Set `IMAGE_TAG` to an older version or `sha-…` – in `.env` next to
`docker-compose.yml`, or in the Portainer stack's environment – and
redeploy. The database schema is only ever added to (new tables and
columns), so an older image still runs on newer data, as long as no
migration says otherwise in the commit log. Take a backup first
([docs/DEPLOYMENT.md](../docs/DEPLOYMENT.md#data-and-backups)).
