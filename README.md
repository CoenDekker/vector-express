# Vector Express

Shared API base URL: `https://vector-express.netlify.app`.

# Install

npm install -g netlify-cli

npm install

This question has more than 30 answers, most suggesting to either downgrade Node.js to pre v17 or to use the legacy SSL provider. Both of those solutions are hacks that leave your builds open to security threats.

Reason For The Error
In Node.js v17, the Node.js developers closed a security hole in the SSL provider. This fix was a breaking change that corresponded with similar breaking changes in the SSL packages in NPM. When you attempt to use SSL in Node.js v17 or later without also upgrading those SSL packages in your package.json, then you will see this error.

The Correct (safe) Solution (for npm users)
Use an up-to-date version of Node.js, and also use packages that are up-to-date with security fixes.

You can first try an update to see if that solves the problem:

npm update
If that is not enough, for many people, the following command will fix the issue:

npm audit fix --force
However, be aware that, for complex builds, the above command will pull in breaking security fixes that can potentially break your build.

Note for Yarn users
Yarn users can use yarn-audit-fix which can be run without installing as a dependency via

npm_config_yes=true npx yarn-audit-fix
or windows powershell:

$env:npm_config_yes = 1; npx yarn-audit-fix
A less heavy-handed (also correct) solution for Webpack
In your Webpack config, set either of the following: (See the ouput.hashFunction docs)

A. (Webpack v5) Set output.hashFunction = 'xxhash64'.
B. (Webpack v4) This will depend on what hash algorithms nodejs supports on your system. Some common options you can try are output.hashFunction = 'sha512' or output.hashFunction = 'sha256'.

# deploy

npm run build

# Compendium APIs

Three separate Express API modules in one npm workspace, deployed together to
one Netlify site named `vector-express`:

| Workspace                    | Source                                | Routes          | Local Port |
| ---------------------------- | ------------------------------------- | --------------- | ---------- |
| `gamelist-express`           | `apps/gamelist-express/src`           | `/api/gamelist` | 8888       |
| `latelegends-express`        | `apps/latelegends-express/src`        | `/api/ll`       | 8889       |
| `cooking-compendium-express` | `apps/cooking-compendium-express/src` | `/api/recipes`  | 8890       |

The combined site exposes `GET /api/hello`. Existing route paths and response
formats are preserved. All three APIs share the same domain:

- `https://vector-express.netlify.app/api/gamelist`
- `https://vector-express.netlify.app/api/ll/all`
- `https://vector-express.netlify.app/api/recipes`

## Install, Build, Test

Use Node.js 22.12+ (a supported LTS release is recommended) and npm 10+.

```sh
npm ci
npm run build
npm test
```

`npm run build` builds the modules and the combined root `functions/api.cjs`
using esbuild. The root `dist` and `functions` directories are deployed together.
Tests live with their app under `apps/*/test`. They invoke the built serverless
handlers with mocked Notion calls, without credentials. The root `npm test`
builds and runs all app tests; to run one app's tests:

```sh
npm test --workspace gamelist-express
npm test --workspace latelegends-express
npm test --workspace cooking-compendium-express
```

Select a single app with npm's workspace flag:

```sh
npm run build --workspace gamelist-express
npm start --workspace latelegends-express
npm start --workspace cooking-compendium-express
```

`npm start` starts the combined API at `http://localhost:8888`. Local development
uses Netlify Dev; put secrets in an untracked root `.env`, or configure them on
the linked Netlify site. Workspace start commands run individual modules separately.

## Deploy

Keep the existing Netlify site. In its domain settings, change the default
Netlify subdomain to `vector-express` (subject to availability). This retains
the site's ID and environment variables and changes its default URL to
`https://vector-express.netlify.app`. Renaming the npm package alone does not
rename the live Netlify site.

Authenticate with Netlify (not `npm login`), then deploy the combined root build
to the existing site. `netlify login` opens a browser so you can authorize the
Netlify account that owns the site. Check that the CLI is authenticated before
deploying:

```sh
npx netlify login
npx netlify status
npx netlify sites:list --filter gamelist-express
npm run deploy
```

The root deploy command builds and publishes all three APIs in one deployment
to the existing `vector-express` site. It selects the root `netlify.toml` rather
than prompting for one of the three workspace apps. Do not run
`netlify link --filter vector-express`: the root project is not an npm workspace,
so that filter cannot match it. Linking is unnecessary because the deploy
command selects the existing site explicitly. The filter on `sites:list` only
avoids its workspace prompt; it does not select an app to deploy. Verify
`vector-express` appears in the list. If deployment reports `Unauthorized:
could not retrieve project`, check `npx netlify status`. An expired session
requires `npx netlify logout --filter gamelist-express` followed by
`npx netlify login` with the Netlify account that owns the site.
You can also set `NETLIFY_SITE_ID` to the existing site's project ID to select it
directly. For CI, configure `NETLIFY_AUTH_TOKEN` and `NETLIFY_SITE_ID` with
access to that site.
For Git-connected deploys, keep the site's base and package directory at the
repository root; the root Netlify configuration handles the combined build,
functions, and `/api/*` rewrite. Do not select an app directory for this site.

Configure all these variables on the single site (including Functions scope):

| API                | Variable                                | Purpose                                                |
| ------------------ | --------------------------------------- | ------------------------------------------------------ |
| Gamelist           | `NOTION_GAMELIST_TOKEN`                 | Integration access to the existing game database       |
| Gamelist           | `GAMELIST_WRITE_KEY`                    | Private `x-api-key` for game writes                    |
| Late Legends       | `NOTION_LL_TOKEN`                       | Integration access to the existing LL database         |
| Late Legends       | `NOTION_LL_DATABASE_ID`                 | Optional database override; existing ID is the default |
| Cooking Compendium | `NOTION_COOKING_COMPENDIUM_TOKEN`       | Integration access to the recipe database              |
| Cooking Compendium | `NOTION_COOKING_COMPENDIUM_DATABASE_ID` | Required recipe database ID                            |
| Cooking Compendium | `COOKING_COMPENDIUM_WRITE_KEY`          | Private `x-api-key` for recipe writes                  |

Share each Notion database with its integration. Generate write keys with
`openssl rand -hex 32`; never expose write keys or Notion tokens in browser code.
Previously committed secrets should be rotated, since deleting them does not
remove them from Git history. LL's legacy write endpoints retain their existing
authentication behavior; this split does not add write-key protection to LL.

## Gamelist

The existing Notion schema and database remain unchanged.

| Method | Route                              | Purpose                             |
| ------ | ---------------------------------- | ----------------------------------- |
| GET    | `/api/gamelist`                    | Full list                           |
| GET    | `/api/gamelist/:cursor`            | Page (`initial` for the first page) |
| GET    | `/api/gamelist/search?name=Rayman` | Search by title                     |
| GET    | `/api/gamelist/options`            | Platform and status options         |
| GET    | `/api/gamelist/game/:id`           | Single game                         |
| POST   | `/api/gamelist`                    | Create game (write key required)    |
| PATCH  | `/api/gamelist/game/:id`           | Edit game (write key required)      |
| DELETE | `/api/gamelist/game/:id`           | Trash game (write key required)     |

Creating a game requires `name`, HTTP(S) `coverUrl`, `platform`, and `status`
(an array of unique non-empty values). Optional fields are `completed`, `heart`, and `ownedPhysical` (booleans),
`developer` (up to 200 characters), and `release` (four-digit year, optional trailing `*`).
Status options conventionally include `playing`, `replaying`, `queued`, `finished`,
`unplayed`, `pause`, and `backlog`; multiple values require a Notion Multi-select.
PATCH accepts any of these fields plus `rating` (select value; empty string clears it).
Empty strings also clear `developer` and `release`. Responses use `image` for the cover URL.
`heart` (renamed from `partner`) maps to the Notion `heart` Checkbox property, defaults to `false` on
create, and is returned as `false` when absent on older pages. PATCH accepts
`true` or `false` and leaves it unchanged when omitted.
`ownedPhysical` maps to the Notion `owned physical` Checkbox property, which must
exist in the game database. It defaults to `false` on create and when absent on
older pages. All game read endpoints include it. PATCH accepts `true` or `false`
and leaves it unchanged when omitted; non-boolean values are rejected.

```sh
curl -X POST https://vector-express.netlify.app/api/gamelist \
  -H 'Content-Type: application/json' \
  -H "x-api-key: $GAMELIST_WRITE_KEY" \
  -d '{"name":"Example Game","coverUrl":"https://example.com/cover.jpg","platform":"PC","status":["queued"]}'
```

The optional IGDB HTTP examples use local `IGDB_CLIENT_ID`, `IGDB_CLIENT_SECRET`,
and `IGDB_ACCESS_TOKEN`; they are not needed by the deployed APIs.

## Late Legends

| Method | Route                          | Purpose                                         |
| ------ | ------------------------------ | ----------------------------------------------- |
| GET    | `/api/ll/:userid`              | Builds for a user (`all` for everyone)          |
| POST   | `/api/ll/add/`                 | Create or update a build by `userid` and `name` |
| GET    | `/api/ll/delete/:userid/:name` | Legacy delete endpoint                          |

JSON and legacy text/plain JSON bodies are accepted for add/update. The existing
LL build schema is unchanged; request examples and fixtures live in the LL app.

## Cooking Compendium

Create a separate Notion database with these exact property names and types:

| Property      | Notion Type   | API Field                               |
| ------------- | ------------- | --------------------------------------- |
| `name`        | Title         | `name` (required on create)             |
| `author`      | Select        | `author` (`"his"`, `"hers"`, or `""`)   |
| `verified`    | Checkbox      | `verified` (boolean)                    |
| `private`     | Checkbox      | `private` (boolean, defaults to false)  |
| `photo`       | Files & media | `photo` (HTTP(S) URL)                   |
| `ingredients` | Rich text     | `ingredients` (newline-separated text)  |
| `preparation` | Rich text     | `preparation` (newline-separated steps) |
| `tags`        | Multi-select  | `tags` (string array)                   |
| `link`        | URL           | `link` (original recipe HTTP(S) URL)    |

All fields except `name` are optional on create. Empty strings clear text, photo,
link, and author fields; an empty array clears tags. `author` accepts only `"his"`,
`"hers"`, or `""` (clears the Notion select). `verified` accepts only JSON booleans;
`false` clears the checkbox. Missing values read as `author: ""` and
`verified: false`. PATCH leaves unspecified fields
unchanged. Reads support both uploaded Notion files and external URLs in the
`photo` property. A photo URL in a write replaces the property with an external
image; omit `photo` when editing other fields to preserve uploaded files and
avoid saving their expiring download URLs. The API does not upload image bytes.
Long text is split into Notion's
2,000-character rich-text chunks, up to 100 chunks per property.

Public list and search responses omit recipes with `private` checked. Public
`GET /api/recipes/:id` returns 404 for private recipes. Supplying the valid
server-side `COOKING_COMPENDIUM_WRITE_KEY` as `x-api-key` includes private
recipes on reads; never expose this key in browser code. The website verifies
Netlify Identity in its own read proxy before making keyed requests. Recipe
responses use `Cache-Control: no-store`. The `private` field accepts only JSON
booleans on writes, and omitted PATCH fields remain unchanged.

| Method | Route                            | Purpose                                                               |
| ------ | -------------------------------- | --------------------------------------------------------------------- |
| GET    | `/api/recipes`                   | All recipes, sorted by title                                          |
| GET    | `/api/recipes/search?name=pasta` | Search by title                                                       |
| GET    | `/api/recipes/options`           | Tag options                                                           |
| GET    | `/api/recipes/:id`               | Single recipe                                                         |
| POST   | `/api/recipes`                   | Create recipe (write key required)                                    |
| PATCH  | `/api/recipes/:id`               | Edit recipe (write key required)                                      |
| DELETE | `/api/recipes/:id`               | Trash recipe (write key required)                                     |
| DELETE | `/api/recipes/tags/:tag`         | Remove tag from all recipes and database options (write key required) |

Tag removal matches the option name case-insensitively and paginates all
matching recipes before updating only their `tags` property. Recipes and their
other fields are never archived or replaced. Once all page updates succeed,
the tag option is removed from the database. Success returns `{ tag, deleted,
updated, tags }`, where `tags` are the remaining database option names. A failure
returns 502 with an error and the number already updated; the tag option is kept
until page updates finish, allowing a retry. A missing tag returns 404.

```sh
curl -X POST https://vector-express.netlify.app/api/recipes \
  -H 'Content-Type: application/json' \
  -H "x-api-key: $COOKING_COMPENDIUM_WRITE_KEY" \
  -d '{"name":"Tomato pasta","ingredients":"200g pasta\n400g tomatoes","preparation":"Boil pasta.\nSimmer tomatoes.\nCombine.","tags":["Dinner"],"photo":"https://example.com/pasta.jpg","link":"https://example.com/recipe"}'
```

Writes without a valid key return `401`, invalid data returns `400`, missing or
foreign/archived recipes return `404`, and missing Notion configuration returns
`503`. Listing and search follow all Notion pagination cursors.
Notion validation failures return `400` with `error` and `details`; the latter
contains Notion's diagnostic for identifying an incorrect property name or type.
The same diagnostic is logged in Netlify Functions.
