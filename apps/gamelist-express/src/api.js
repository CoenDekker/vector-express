import express, { Router } from "express";
import serverless from "serverless-http";
import cors from "cors";
import { Client } from "@notionhq/client";

const api = express();
const router = Router();

let run;
let bundle = [];
let cache = { date: null, data: null };
let notion;
const statusOrder = ["playing", "replaying", "queued", "finished", "unplayed", "pause", "backlog"];

api.use(cors());

api.use("/api/", router);

router.get("/hello", (req, res) => res.send("Hello World!"));

router.get("/gamelist/search", async (req, res) => {
  const name = req.query.name;
  if (typeof name !== "string" || !name.trim()) {
    return res.status(400).json({ error: "name is required." });
  }
  if (!process.env.NOTION_GAMELIST_TOKEN) {
    return res.status(503).json({ error: "Gamelist access is not configured." });
  }

  try {
    const client = new Client({ auth: process.env.NOTION_GAMELIST_TOKEN });
    const matches = [];
    let cursor;
    do {
      const result = await client.databases.query({
        database_id: "1f41efa65d6e47eebe88b6313a2f9889",
        filter: { property: "title", title: { contains: name.trim() } },
        sorts: [{ property: "title", direction: "ascending" }],
        page_size: 100,
        start_cursor: cursor,
      });
      matches.push(...result.results.map(getGameObject));
      cursor = result.next_cursor;
    } while (cursor);
    res.json(matches);
  } catch (error) {
    console.error("Failed to search Gamelist", error);
    res.status(500).json({ error: "Unable to search Gamelist." });
  }
});

router.get("/gamelist/game/:id", async (req, res) => {
  if (!process.env.NOTION_GAMELIST_TOKEN) {
    return res.status(503).json({ error: "Gamelist access is not configured." });
  }

  try {
    const client = new Client({ auth: process.env.NOTION_GAMELIST_TOKEN });
    const page = await client.pages.retrieve({ page_id: req.params.id });
    if (page.parent?.database_id?.replace(/-/g, "") !== "1f41efa65d6e47eebe88b6313a2f9889" || page.archived) {
      return res.status(404).json({ error: "Game not found." });
    }
    res.json(getGameObject(page));
  } catch (error) {
    if (error.code === "object_not_found" || error.code === "validation_error") {
      return res.status(404).json({ error: "Game not found." });
    }
    console.error("Failed to load game", error);
    res.status(500).json({ error: "Unable to load game." });
  }
});

router.get("/gamelist/options", async (req, res) => {
  if (!process.env.NOTION_GAMELIST_TOKEN) {
    return res.status(503).json({ error: "Gamelist access is not configured." });
  }

  try {
    const client = new Client({ auth: process.env.NOTION_GAMELIST_TOKEN });
    const database = await client.databases.retrieve({
      database_id: "1f41efa65d6e47eebe88b6313a2f9889",
    });
    res.set("Cache-Control", "public, max-age=300").json({
      platforms: getPropertyOptionNames(database.properties?.platform),
      statuses: getPropertyOptionNames(database.properties?.status),
    });
  } catch (error) {
    console.error("Failed to load Gamelist options", error);
    res.status(500).json({ error: "Unable to load Gamelist options." });
  }
});

router.patch("/gamelist/game/:id", express.json(), async (req, res) => {
  if (!process.env.GAMELIST_WRITE_KEY || req.get("x-api-key") !== process.env.GAMELIST_WRITE_KEY) {
    return res.status(401).json({ error: "Unauthorized." });
  }

  const changes = req.body;
  const fields = ["name", "coverUrl", "platform", "status", "rating", "completed", "heart", "ownedPhysical", "developer", "release"];
  if (!changes || typeof changes !== "object" || Array.isArray(changes) ||
    !Object.keys(changes).length || Object.keys(changes).some((field) => !fields.includes(field))) {
    return res.status(400).json({ error: `Provide one or more of: ${fields.join(", ")}.` });
  }

  const properties = {};
  let statusChange;
  for (const [field, value] of Object.entries(changes)) {
    if (field === "completed" || field === "heart" || field === "ownedPhysical") {
      if (typeof value !== "boolean") {
        return res.status(400).json({ error: `${field} must be a boolean.` });
      }
      properties[field === "ownedPhysical" ? "owned physical" : field] = { checkbox: value };
      continue;
    }
    if (field === "status") {
      const statuses = Array.isArray(value) ? value : [value];
      if (!statuses.length || statuses.some((status) => typeof status !== "string" || !status.trim()) ||
        new Set(statuses).size !== statuses.length) {
        return res.status(400).json({ error: "status must contain one or more unique non-empty values." });
      }
      statusChange = statuses;
      continue;
    }
    if (field === "developer" || field === "release") {
      if (typeof value !== "string" || (field === "developer" && value.length > 200) ||
        (field === "release" && value.trim() && !/^\d{4}\*?$/.test(value.trim()))) {
        return res.status(400).json({ error: `Invalid ${field}.` });
      }
      properties[field] = { rich_text: value.trim() ? [{ text: { content: value.trim() } }] : [] };
      continue;
    }
    if (typeof value !== "string" || (field !== "rating" && !value.trim())) {
      return res.status(400).json({ error: `${field} must be a non-empty string.` });
    }
    if (field === "name") {
      properties.title = { title: [{ text: { content: value.trim() } }] };
    } else if (field === "coverUrl") {
      let cover;
      try {
        cover = new URL(value);
      } catch {
        return res.status(400).json({ error: "coverUrl must be an HTTP(S) URL." });
      }
      if (!["http:", "https:"].includes(cover.protocol)) {
        return res.status(400).json({ error: "coverUrl must be an HTTP(S) URL." });
      }
      properties.cover = { files: [{ name: "cover", type: "external", external: { url: cover.href } }] };
    } else if (field === "platform") {
      properties.platform = { multi_select: [{ name: value.trim() }] };
    } else if (field === "rating") {
      properties.rating = { select: value.trim() ? { name: value.trim() } : null };
    }
  }

  if (!process.env.NOTION_GAMELIST_TOKEN) {
    return res.status(503).json({ error: "Gamelist write access is not configured." });
  }

  try {
    const client = new Client({ auth: process.env.NOTION_GAMELIST_TOKEN });
    const existing = await client.pages.retrieve({ page_id: req.params.id });
    if (existing.parent?.database_id?.replace(/-/g, "") !== "1f41efa65d6e47eebe88b6313a2f9889" || existing.archived) {
      return res.status(404).json({ error: "Game not found." });
    }
    if (statusChange) {
      const statusType = existing.properties?.status?.type;
      if (statusChange.length > 1 && statusType !== "multi_select") {
        return res.status(400).json({ error: "The Notion status property must be multi-select to save multiple statuses." });
      }
      properties.status = makeStatusProperty(statusType, statusChange);
    }
    const page = await client.pages.update({ page_id: req.params.id, properties });
    cache = { date: null, data: null };
    res.json(getGameObject(page));
  } catch (error) {
    if (error.code === "object_not_found") {
      return res.status(404).json({ error: "Game not found." });
    }
    if (error.code === "validation_error") {
      console.error("Notion rejected Gamelist update:", error.message);
      return res.status(400).json({ error: "Invalid game update.", details: error.message });
    }
    console.error("Failed to update game", error);
    res.status(500).json({ error: "Unable to update game." });
  }
});

router.delete("/gamelist/game/:id", async (req, res) => {
  if (!process.env.GAMELIST_WRITE_KEY || req.get("x-api-key") !== process.env.GAMELIST_WRITE_KEY) {
    return res.status(401).json({ error: "Unauthorized." });
  }
  if (!process.env.NOTION_GAMELIST_TOKEN) {
    return res.status(503).json({ error: "Gamelist write access is not configured." });
  }

  try {
    const client = new Client({ auth: process.env.NOTION_GAMELIST_TOKEN });
    const existing = await client.pages.retrieve({ page_id: req.params.id });
    if (existing.parent?.database_id?.replace(/-/g, "") !== "1f41efa65d6e47eebe88b6313a2f9889" || existing.archived) {
      return res.status(404).json({ error: "Game not found." });
    }

    const deleted = await client.pages.update({
      page_id: req.params.id,
      in_trash: true,
    });
    cache = { date: null, data: null };
    res.json({ id: deleted.id, deleted: true });
  } catch (error) {
    if (error.code === "object_not_found") {
      return res.status(404).json({ error: "Game not found." });
    }
    console.error("Failed to delete game", error);
    res.status(500).json({ error: "Unable to delete game." });
  }
});

router.get("/gamelist/:id", (req, res) => {
  if (!process.env.NOTION_GAMELIST_TOKEN) {
    return res.status(503).json({ error: "Gamelist access is not configured." });
  }
  notion = new Client({
    auth: process.env.NOTION_GAMELIST_TOKEN,
  });
  (async () => {
    const result = await getNotionData(
      req.params.id === "initial" ? undefined : req.params.id
    );

    const trimmedResult = [];
    result.results.forEach((gamedata) => {
      trimmedResult.push(getGameObject(gamedata));
    });
    res.json(trimmedResult);

    // const uniqueTrimmedResult = removeDuplicatesAndSort(trimmedResult, "id");

    // res.json(uniqueTrimmedResult);
  })();
});

router.get("/gamelist", (req, res) => {
  if (!process.env.NOTION_GAMELIST_TOKEN) {
    return res.status(503).json({ error: "Gamelist access is not configured." });
  }
  (async () => {
    try {
      notion = new Client({
        auth: process.env.NOTION_GAMELIST_TOKEN,
      });
      run = 1;
      await startNotionLooper(res, undefined, run);
    } catch (error) {
      console.error("Failed to load Gamelist data", error);
      if (!res.headersSent) {
        res.status(500).json({ error: "Unable to load Gamelist data." });
      }
    }
  })();
});

router.post("/gamelist", express.json(), async (req, res) => {
  if (!process.env.GAMELIST_WRITE_KEY || req.get("x-api-key") !== process.env.GAMELIST_WRITE_KEY) {
    return res.status(401).json({ error: "Unauthorized." });
  }

  const { name, coverUrl, platform, status, developer, release, heart = false, ownedPhysical = false } = req.body || {};
  const statuses = Array.isArray(status) ? status : [status];
  const completed = req.body?.completed ?? false;
  if (typeof completed !== "boolean") {
    return res.status(400).json({ error: "completed must be a boolean." });
  }
  if (typeof heart !== "boolean") {
    return res.status(400).json({ error: "heart must be a boolean." });
  }
  if (typeof ownedPhysical !== "boolean") {
    return res.status(400).json({ error: "ownedPhysical must be a boolean." });
  }
  if (developer !== undefined && (typeof developer !== "string" || developer.length > 200)) {
    return res.status(400).json({ error: "Invalid developer." });
  }
  if (release !== undefined && (typeof release !== "string" || (release.trim() && !/^\d{4}\*?$/.test(release.trim())))) {
    return res.status(400).json({ error: "Invalid release year." });
  }
  const required = { name, coverUrl, platform };
  const missing = Object.entries(required)
    .filter(([, value]) => typeof value !== "string" || !value.trim())
    .map(([field]) => field);

  if (missing.length) {
    return res.status(400).json({ error: "Missing or invalid required fields.", fields: missing });
  }

  let cover;
  try {
    cover = new URL(coverUrl);
  } catch {
    return res.status(400).json({ error: "coverUrl must be an HTTP(S) URL." });
  }
  if (!["http:", "https:"].includes(cover.protocol)) {
    return res.status(400).json({ error: "coverUrl must be an HTTP(S) URL." });
  }
  if (!statuses.length || statuses.some((value) => typeof value !== "string" || !value.trim()) ||
    new Set(statuses).size !== statuses.length) {
    return res.status(400).json({ error: "status must contain one or more unique non-empty values." });
  }

  if (!process.env.NOTION_GAMELIST_TOKEN) {
    return res.status(503).json({ error: "Gamelist write access is not configured." });
  }

  try {
    const client = new Client({ auth: process.env.NOTION_GAMELIST_TOKEN });
    const database = await client.databases.retrieve({
      database_id: "1f41efa65d6e47eebe88b6313a2f9889",
    });
    const statusType = database.properties?.status?.type;
    if (statuses.length > 1 && statusType !== "multi_select") {
      return res.status(400).json({ error: "The Notion status property must be multi-select to save multiple statuses." });
    }
    const page = await client.pages.create({
      parent: { database_id: "1f41efa65d6e47eebe88b6313a2f9889" },
      properties: {
        title: { title: [{ text: { content: name.trim() } }] },
        cover: { files: [{ name: "cover", type: "external", external: { url: cover.href } }] },
        platform: { multi_select: [{ name: platform.trim() }] },
        status: makeStatusProperty(statusType, statuses),
        completed: { checkbox: completed },
        heart: { checkbox: heart },
        "owned physical": { checkbox: ownedPhysical },
        ...(developer?.trim() ? { developer: { rich_text: [{ text: { content: developer.trim() } }] } } : {}),
        ...(release?.trim() ? { release: { rich_text: [{ text: { content: release.trim() } }] } } : {}),
      },
    });
    cache = { date: null, data: null };
    res.status(201).json(getGameObject(page));
  } catch (error) {
    console.error("Failed to add game", error);
    if (error.code === "validation_error") {
      return res.status(400).json({ error: "Invalid game details.", details: error.message });
    }
    res.status(500).json({ error: "Unable to add game." });
  }
});

function makeStatusProperty(type, statuses) {
  if (type === "multi_select") return { multi_select: statuses.map((name) => ({ name })) };
  const [name] = statuses;
  if (type === "status") return { status: { name } };
  if (type === "select") return { select: { name } };
  throw new Error(`Unsupported Notion status property type: ${type || "missing"}.`);
}

function getPropertyOptionNames(property) {
  const options = property?.[property.type]?.options;
  return Array.isArray(options) ? options.map((option) => option.name).filter(Boolean) : [];
}

async function startNotionLooper(res, next_cursor = undefined, run = 1) {
  let result = await getNotionData(next_cursor);

  if (run === 1) {
    if (result.results[0].last_edited_time === cache.date) {
      // nothing changed, return cache
      console.log("cache hit");
      return res.json(cache.data);
    } else {
      // set cache date and keep going
      cache.date = result.results[0].last_edited_time;
    }
  }

  // on response, add result to bundle
  bundle = [...bundle, ...result.results];

  if (result.has_more) {
    // if this is not all, do it again using the new next_cursor
    next_cursor = result.next_cursor;
    console.log("requesting new data using", next_cursor);
    run = run + 1;
    await startNotionLooper(res, next_cursor, run);
  } else {
    const trimmedResult = [];

    bundle.forEach((gamedata) => {
      trimmedResult.push(getGameObject(gamedata));
    });

    const uniqueTrimmedResult = removeDuplicatesAndSort(trimmedResult, "id");

    bundle.splice(0, bundle.length);

    // set final as cache
    cache.data = uniqueTrimmedResult;

    // once done, return the bundle
    res.json(uniqueTrimmedResult);
  }
}

async function getNotionData(next_cursor) {
  const result = await notion.databases.query({
    database_id: "1f41efa65d6e47eebe88b6313a2f9889",
    start_cursor: next_cursor,
    sorts: [
      {
        timestamp: "last_edited_time",
        direction: "descending",
      },
    ],
  });

  return result;
}

export const handler = serverless(api);

function removeDuplicatesAndSort(arr, prop) {
  const seen = new Map();
  arr.filter((item) => {
    const value = item[prop];
    if (!seen.has(value)) {
      seen.set(value, true);
      return true;
    }
    return false;
  });

  const orderedStatuses = [...new Set([...statusOrder, ...arr.flatMap((game) => game.status)])];
  const groupedByStatus = arr.reduce((acc, obj) => {
    const status = orderedStatuses.find((value) => obj.status.includes(value));
    if (!status) return acc;
    if (!acc[status]) {
      acc[status] = [];
    }
    acc[status].push(obj);
    return acc;
  }, {});

  for (const status in groupedByStatus) {
    if (groupedByStatus.hasOwnProperty(status)) {
      groupedByStatus[status].sort((a, b) => {
        // Sort by rating (high to low)
        if (b.rating !== a.rating) {
          return b.rating - a.rating;
        }
        // If rating is the same, sort by name (alphabetically)
        return a.name.localeCompare(b.name);
      });
    }
  }

  const result = [];

  for (const status of orderedStatuses) {
    if (groupedByStatus[status]) {
      result.push(...groupedByStatus[status]);
    }
  }

  return result;
}

function getGameObject(gamedata) {
  const statusProperty = gamedata.properties?.status;
  return {
    id: gamedata.id,
    status: statusProperty?.multi_select?.map((tag) => tag.name) ||
      [statusProperty?.status?.name || statusProperty?.select?.name].filter(Boolean),
    rating: gamedata.properties?.rating?.select?.name || "",
    image: gamedata.properties?.cover?.files?.[0]?.external?.url ||
      gamedata.properties?.cover?.files?.[0]?.file?.url ||
      gamedata.properties?.cover?.files?.[0]?.name || "",
    name: gamedata.properties?.title?.title?.[0]?.plain_text || "",
    platform: gamedata.properties?.platform?.multi_select?.map((platform) => platform.name).join(", ") || "",
    developer: gamedata.properties?.developer?.rich_text?.map((text) => text.plain_text).join("") || "",
    release: gamedata.properties?.release?.rich_text?.map((text) => text.plain_text).join("") || "",
    completed: gamedata.properties?.completed?.checkbox ?? false,
    heart: gamedata.properties?.heart?.checkbox ?? false,
    ownedPhysical: gamedata.properties?.["owned physical"]?.checkbox ?? false,
  };
}
