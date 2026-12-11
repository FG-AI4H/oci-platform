# Runbook: the offline fallback for the December 2026 workshop

The whole platform on the facilitator's laptop, with the workshop seed, and no route to the internet (#655, item 5). It is the fallback when `dev` cannot be reached in the room: the facilitator shows Thursday's script on the projector from the laptop, or plays the recordings of each exercise. What happens in the room, session by session, is in the [run sheet](./workshop-2026-12.md).

**Status.** Run on 2 December 2026 from the code on `main` at the time: the stack was built, seeded with the real NIH slice and walked through sessions 1 to 4b of the run sheet, in French, with the run sheet's roles, with no container able to reach the internet. Every step passed and nothing tried to leave the laptop ([What was proven](#what-was-proven)). It is a demonstration on one laptop, **not** a hands-on room: see [What does not work offline](#what-does-not-work-offline).

Run again on 11 December 2026 from `main` at `fe022c2`, after the subgroup labels started following the interface language (#880) and the workshop dataset's use terms were corrected (#896, #898): the stack was rebuilt and seeded, the six sessions passed and nothing tried to leave the laptop. The recorded walk needed two corrections first: it looked for the English row « 60 and over », and its sign-in step could land on the dashboard when a response still in flight set the session cookie again.

## How "offline" is enforced

The disconnection is built into the stack, so it is the same whether or not the laptop has a network.

- `infra/local/docker-compose.offline.yml` puts Postgres, Redis, MinIO (the S3 store), the migrate task, the API and the web app on a Docker network with `internal: true`. Such a network has no gateway: a container on it cannot open a connection to the internet, and its name lookups for anything outside the stack fail.
- One small container, `gateway` (`infra/local/offline/gateway.mjs`), is on that network and on an ordinary one. It forwards three fixed ports from `127.0.0.1` on the laptop to three fixed containers, and nothing else: web on 3655, API on 3656, S3 on 9655. It is how the browser reaches the stack, never a way out of it.
- In the recorded walk, the browser itself refuses every request that is not for `localhost`, `127.0.0.1` or a `*.localhost` name, and lists it in `blocked-requests.json`. A session fails if the list grows.

S3 answers as `minio.localhost:9655` on both sides. The API signs each download address for the host it talks to, so the containers and the browser must use the same host and port (#878); Chrome resolves every `*.localhost` name to `127.0.0.1`, which is the gateway.

## What you need

Prepared **while the laptop is online**, once:

| What                                                       | How                                                                                                                                                                                                                           |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Docker Desktop, running                                    | `open -a Docker`, then `docker info` answers.                                                                                                                                                                                 |
| Node 24 and pnpm, the repository checked out, dependencies | `pnpm install --frozen-lockfile` in the checkout. Run `pnpm radiology-workshop --help` once, so the pnpm version is cached.                                                                                                   |
| The images of the stack                                    | `docker compose -f infra/local/docker-compose.offline.yml build` (about 5 minutes; needs the network for packages and the web font), then `docker compose -f infra/local/docker-compose.offline.yml pull --ignore-buildable`. |
| The 200 prepared workshop images                           | The work directory of [demo-seed.md, "Preparing the real data"](../for-operators/demo-seed.md#preparing-the-real-data), step 4. Not in the repository. Kept outside it.                                                       |
| For the recorded walk only: Playwright's Chromium          | `pnpm --filter @oci/web exec playwright install chromium`                                                                                                                                                                     |

Ports 3655, 3656 and 9655 must be free on the laptop (`lsof -nP -iTCP:3655 -sTCP:LISTEN`). The stack has its own project name, containers, volumes and ports, so it runs next to the everyday local stack of `infra/local/docker-compose.yml`.

## Start and seed

From the repository root, in one terminal. `COMPOSE_FILE` points every `docker compose` command of that terminal at the offline stack (in any shell, zsh included):

```bash
export COMPOSE_FILE=infra/local/docker-compose.offline.yml
```

| #   | Do                                                                                                                                                                                                                                                                                         | Expect                                                                                                                                 |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| S1  | `docker compose up -d postgres redis minio minio-bucket gateway`                                                                                                                                                                                                                           | `docker logs oci-offline-minio-bucket-1` says the bucket `oci-datasets-local` was created (or exists).                                 |
| S2  | Upload the images: `AWS_ACCESS_KEY_ID=minioadmin AWS_SECRET_ACCESS_KEY=minioadmin pnpm radiology-workshop upload --work-dir <work directory> --bucket oci-datasets-local --endpoint http://localhost:9655`                                                                                 | `Verified 200 image file(s)`, then `uploaded=204` (`skipped=204` on a second run). It refuses files that differ from `selection.json`. |
| S3  | `docker compose up -d`: the migrate task applies the migrations, the demo seed and the `radiology-workshop` profile, then the API and the web app start.                                                                                                                                   | `docker logs oci-offline-migrate-1` ends with `seed-profile: radiology-workshop: done`. **`SKIPPED`** means S2 did not finish.         |
| S4  | Smoke check: `scripts/workshop-smoke.sh --base-url http://localhost:3655 --api-url http://localhost:3656 --dataset nih-chestxray14-workshop --task nih-chestxray14-finding --predictions packages/database/seed/profiles/radiology-workshop/fixtures/nih-chestxray14-workshop/model-a.csv` | `6 passed, 0 failed, 1 skipped`.                                                                                                       |
| S5  | Proof of no egress (below).                                                                                                                                                                                                                                                                | Every line `BLOCKED` for `api` and `web`.                                                                                              |

If S2 answers `The manifest in <work directory> is not the one in the profile`, the profile's manifest changed after the images were prepared. Run `pnpm radiology-workshop generate --work-dir <work directory>` once, then S2 again: it copies the current manifest and bundled files next to the images and does not touch the images.

S1 to S3 take under a minute on a recent laptop. The images stay in the MinIO volume: after a `docker compose down` (without `-v`), `docker compose up -d` starts again without S2.

**Proof of no egress.** Each application container tries a name lookup and three HTTPS addresses, among them Cognito and the font host:

```bash
PROBE='const dns=require("node:dns").promises;(async()=>{for(const [n,f] of [["dns example.com",()=>dns.lookup("example.com")],["https 1.1.1.1",()=>fetch("https://1.1.1.1",{signal:AbortSignal.timeout(5000)})],["https cognito-idp.eu-central-1.amazonaws.com",()=>fetch("https://cognito-idp.eu-central-1.amazonaws.com",{signal:AbortSignal.timeout(5000)})],["https fonts.gstatic.com",()=>fetch("https://fonts.gstatic.com",{signal:AbortSignal.timeout(5000)})]]){try{const r=await f();console.log(n,"REACHED",r.status??"")}catch(e){console.log(n,"BLOCKED",e.cause?.code??e.code??e.name)}}})()'
for c in api web; do echo "== $c"; docker exec oci-offline-$c-1 /nodejs/bin/node -e "$PROBE"; done
docker network inspect oci-offline_offline --format 'internal={{.Internal}}'
```

On 2 December: `EAI_AGAIN` for every name and `ENETUNREACH` for the bare address, from `api`, `web` and the migrate image; `internal=true`. The same probe from `gateway` reaches all four, as it should: it is the only container with a way out, and it only forwards inward.

## Sign in

Open `http://localhost:3655` in Chrome or Edge: they resolve `minio.localhost` themselves, which the images and downloads need. Safari and Firefox were not tried. The stack runs with `OCI_ENV=local`: **there is no Cognito and no password**. « Se connecter » shows a form with two fields:

- **Utilisateur**: any name. The same name is the same person (same pseudonym, same quota, same cards).
- **Rôles**: the platform groups, comma-separated, lowercase, as in the run sheet's [Roles and accounts](./workshop-2026-12.md#roles-and-accounts).

To change role, « Se déconnecter » and sign in again with other groups. The recorded walk used these, one name per role of the run sheet:

| Role in the room           | Utilisateur                | Rôles                               |
| -------------------------- | -------------------------- | ----------------------------------- |
| Presenter (projector)      | `presentateur`             | `regulator,task-supervisor`         |
| Reading manager            | `responsable-lecture`      | `campaign-manager,host,participant` |
| Pairs (engineer's account) | `binome-1`, `binome-2`     | `campaign-manager,host,participant` |
| Readers                    | `lecteur-1` to `lecteur-3` | `annotator,participant`             |
| Arbiter                    | `arbitre`                  | `arbitration-annotator,participant` |
| Evaluation-method reviewer | `relecteur-methodes`       | `evaluation-reviewer,participant`   |
| Read-only role             | `autorite`                 | `regulator`                         |

Do not reuse a name for two roles: the reviewer must not be the person who declared a method version, and the arbiter must hold no other reading group, exactly as on `dev`.

## Run the script and record it

Live: follow the run sheet's sessions 1 to 4b in the browser, with the accounts above.

Recorded: `apps/web/e2e/_offline-fallback.spec.ts` walks sessions 1 to 4b with the run sheet's roles, in French, and saves one video per session. It needs a **freshly seeded** stack, since the run sheet's slugs are fixed (see [Reset](#reset)). It takes about four minutes.

```bash
mkdir -p <folder outside the repository>
OFFLINE_VIDEO_DIR=<that folder> \
  pnpm --filter @oci/web exec playwright test -c playwright.offline.config.ts
```

It is kept out of the normal suite: `playwright.config.ts` ignores it, and its own config, `playwright.offline.config.ts`, neither starts a server nor touches the everyday local database.

What each session does, on camera; the people off camera work in their own browser windows at the same time:

| Video                                     | On camera                                                                                                                                                                                                                                                                                                                     | Off camera                                       |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| `session-1-cas-usage.webm`                | 1.2 `/use-case` for brain CT, then chest X-ray, which finds the workshop dataset and task; 1.3 to 1.5 the room's model card: triage in an emergency gives III, standalone diagnosis IV, triage outside emergency II; saved as a draft under the presenter.                                                                    |                                                  |
| `session-2-jeu-de-donnees.webm`           | 2.1 the workshop dataset, its provenance, the three teaching files downloaded; 2.2 a PRIVATE record `atelier-1-tdm-cerebral`; 2.3 the wizard to a published 1.0.0 with no files and one DUO term.                                                                                                                             |                                                  |
| `session-3-campagne-de-lecture.webm`      | 3.1 the reading manager starts the campaign; 3.2 and 3.3 the first reader reads all 60 images (keys 1 and 2, « Valider »); 3.4 the progress.                                                                                                                                                                                  | Readers 2 and 3 read their 60 each.              |
| `session-3b-accord-arbitrage-export.webm` | 3.6 the arbiter settles every disagreement with a justification; 3.7 « Accord entre lecteurs » (Fleiss' kappa 0,55, 20 tasks sent to arbitration in the recorded run); 3.8 the CSV and JSON exports.                                                                                                                          |                                                  |
| `session-4-evaluer.webm`                  | 4.1 the draft card B seen by the reviewer, the published card A; 4.2 the pair's own card, submitted for review; 4.3 the template, then `model-c.csv` refused by the format check; 4.4 `model-a.csv` valid, linked, scored; 4.5 per class and by subgroup; 4.6 B's result with the « 60 ans et plus » row, then the task page. | Pair 2 files its card and submits `model-b.csv`. |
| `session-4b-lire-les-preuves.webm`        | 4.7 A's evidence summary, « Résultat provisoire »; 4.8 the reviewer opens the review of `oci-predictions-scoring` 1.0.0 and approves it; 4.10 publishes the pair's card A; 4.9 the result now published; 4.11 the read-only role filters the audit trail and verifies the chain (« Intacte »); B's summary, section 6.        |                                                  |

The folder also receives `blocked-requests.json` (the browser's refused requests: empty on 2 December), `files/` (the teaching files, the template and the two annotation exports as downloaded) and `session-4b-synthese-modele-a.pdf`, `-b.pdf` (the two evidence summaries, printed). The recordings of 2 December are on the facilitator's laptop, outside the repository; they contain the public NIH images and no participant data.

## Reset

| What                               | How                                                                                                                                                                                                                                                                                                           |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Everything, back to freshly seeded | `docker compose down -v`, then S1 to S3. Under a minute. Needed before a second recorded walk: the room's card, dataset, method review and published card are not touched by the profile reset.                                                                                                               |
| Only readings and submissions      | The profile reset, as on `dev` but local: `docker compose run --rm --no-deps -e OCI_SEED_RESET=radiology-workshop migrate` (dry run), then the same with `-e OCI_SEED_RESET_CONFIRM=radiology-workshop@local`. On 2 December it removed 2 submissions and 200 assignments and put the campaign back to READY. |

## Stop

`docker compose down` stops and removes the containers and keeps the two volumes (database and images). `docker compose down -v` also deletes the volumes. Nothing is left listening on the laptop either way.

## What does not work offline

| What                                                    | Offline                                                                                                                                                                                                                                                           |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Participants on their own devices                       | **No.** The ports are bound to `127.0.0.1`, and the local sign-in has no password: anyone who reaches it can sign in with any role. Never open it to a room network. The fallback is the facilitator's laptop on the projector, or the recordings.                |
| Cognito: real accounts, passwords, MFA, the roster      | Not used. `pnpm provision-users`, temporary passwords and password resets need AWS. The local form replaces them; **Admin → User & group management** works on an in-memory stand-in and does not change what an account can do (the groups typed at sign-in do). |
| Building the images, installing dependencies            | Needs the network: do it before (see [What you need](#what-you-need)).                                                                                                                                                                                            |
| Links to other sites                                    | Shown, not opened: the NIH download page and the DOI on the dataset page, the footer's GitHub and ITU links. Nothing on any page loads from outside: fonts are bundled at build time.                                                                             |
| E-mail                                                  | None is sent locally.                                                                                                                                                                                                                                             |
| Data use agreements, ORCID, sealed container evaluation | Off locally: DocuSeal, ORCID and the evaluation queue are not configured, and the API refuses those requests. None is on Thursday's programme.                                                                                                                    |
| The French guides behind « Aide »                       | The help page links to the guides on GitHub, which do not open. Print them beforehand, or open them from the checkout (`docs/**/*.fr.md`).                                                                                                                        |
| Branch B, the brain CT sample                           | Not tried offline. The host's exams never go on the laptop.                                                                                                                                                                                                       |
| What the room did on `dev`                              | Not on the laptop. The offline stack starts from the seed; switching to it mid-session means starting that exercise again.                                                                                                                                        |

## What was proven

On 2 December 2026, on the stack above, built from `main`:

- the stack started, migrated and seeded the `radiology-workshop` profile with the real images, with no container able to reach the internet; the smoke check passed;
- sessions 1 to 4b ran end to end in French with the run sheet's roles: 180 readings, 20 arbitrations, Fleiss' kappa shown, both exports, model A and B scored with the same overall figures (accuracy 90 %), B's accuracy at 73,1 % in **60 and over** against 98,5 % in the other bands, the method version approved, the result published, the audit chain « Intacte »;
- the browser made no request outside the laptop, and no container logged an attempt to reach one.

Observed on the way, for the run sheet's [Not verified](./workshop-2026-12.md#not-verified-check-at-the-rehearsal) list (on the local stack, not on `dev`): the publish wizard accepts a PRIVATE version with no distribution and one DUO term (item 3); `model-c.csv` is refused by the format check (item 7); the audit trail page is in French (« Piste d’audit », « Vérifier la chaîne », « Appliquer les filtres »), not English (item 8); the subgroup labels on the result page are English ("Female", "60 and over"), as written in the dataset's metadata (item 6: the 60+ gap shows, no band is masked); B's result is linked to the pair's draft card, but its result page shows no card, for the pair as for the read-only role (« aucune n’est liée, ou la fiche liée n’est pas encore publiée »), and the evidence summary read by the read-only role says « Aucune fiche de modèle n’est liée à cette soumission » rather than that the card is a draft (item 5, and step 4.7 of the run sheet).
