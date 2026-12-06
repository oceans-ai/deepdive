# deepdive web app

Angular 22 (Angular Material 22, the `@angular/build` application builder), signed in through Keycloak and talking to
the platform API (`functions/src/api`). Node 22.

- Local development: `docs/LOCAL-DEV.md` (the dev stack runs `npm run start:local` in the `frontend` container,
  http://localhost:4200, with `src/environments/environment.local.ts`).
- Build: `npx ng build` (output in `dist/dive`); `npm run build:local` for the local configuration.
- Install: `npm ci --legacy-peer-deps` (one library, ngx-toastr, has no Angular 22 release yet; it works unchanged).
- Checks: the browser and API checks in `dev/smoke` (there are no unit tests).
