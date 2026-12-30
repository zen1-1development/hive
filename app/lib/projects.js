'use strict';
// What Hive knows about each game folder: its Rojo project and the Studio place it belongs to.
const fs = require('fs');
const path = require('path');
const S = require('./store');
const settings = require('./settings');

const read = new Map(); // file -> { mtime, info }, so a state request costs one stat per game
function rojo(dir) {
  const main = path.join(dir, 'default.project.json');
  let file = S.exists(main) ? main : null;
  if (!file) { try { const f = fs.readdirSync(dir).find((n) => n.endsWith('.project.json')); file = f ? path.join(dir, f) : null; } catch { return null; } }
  if (!file) return null;
  let mtime;
  try { mtime = fs.statSync(file).mtimeMs; } catch { return null; }
  const had = read.get(file);
  if (had && had.mtime === mtime) return had.info;
  const j = S.readJson(file, {}) || {};
  const info = { file: path.basename(file), name: String(j.name || path.basename(dir)).slice(0, 80), placeIds: (Array.isArray(j.servePlaceIds) ? j.servePlaceIds : []).filter(Number.isSafeInteger).slice(0, 20) };
  read.set(file, { mtime, info });
  return info;
}

const about = (p) => ({ rojo: rojo(p.path), place: p.place || null });
const state = () => Object.fromEntries(settings.get().projects.map((p) => [p.path, about(p)]));

// The engine tells an agent which Studio place belongs to the game it works on.
function forPath(dir) { const p = settings.get().projects.find((x) => x.path === dir); return p ? { name: p.name, path: p.path, ...about(p) } : null; }

function setPlace({ path: dir, place }) {
  const p = settings.get().projects.find((x) => x.path === dir);
  if (!p) throw new S.Fail(404, 'That game is not in Hive any more.');
  const name = String(place?.name || '').trim().slice(0, 100);
  if (place && !name) throw new S.Fail(400, 'Pick a place.');
  const was = p.place ? p.place.placeId || p.place.name : null, will = place ? (Number.isSafeInteger(Number(place.placeId)) ? Number(place.placeId) : 0) || name : null;
  if (was !== will) p.linked = (p.linked || 0) + 1; // "always allow" was for the place before this one
  if (place) p.place = { name, placeId: Number.isSafeInteger(Number(place.placeId)) ? Number(place.placeId) : 0 }; else delete p.place;
  settings.save();
  return { place: p.place || null };
}

/* The person pressed "use the place that is open": a game for it, linked right away. A game in Hive is a folder, for its agents. Here Hive makes an empty one of its own,
   <Hive>/games/<name>, because nobody picked one and nothing outside Hive may be touched. With several places open and none named the answer is the list, and nothing is made. */
const GAMES = path.join(S.HOME, 'games');
async function fromPlace({ studio: id } = {}) {
  if (id !== undefined && typeof id !== 'string') throw new S.Fail(400, 'Pick a place.');
  const now = await require('./studio').refresh(), open = now.places.filter((p) => Number(p.placeId) || (p.name && p.name !== 'Studio without a place'));
  if (!open.length) throw new S.Fail(409, now.problem || 'No place is open in Studio. Open your game there, then try again.', { fix: 'studio' });
  if (!id && open.length > 1) return { places: open };
  const p = id ? open.find((x) => x.id === id) : open[0];
  if (!p) throw new S.Fail(404, 'That place is not open any more.');
  const placeId = Number(p.placeId) || 0, low = (s) => String(s).trim().toLowerCase();
  // From here on nothing waits, so two presses can't make two games.
  let game = settings.get().projects.find((x) => x.place && (placeId ? x.place.placeId === placeId : !x.place.placeId && low(x.place.name) === low(p.name)));
  const made = !game;
  if (made) {
    const name = S.cleanName(p.name, 60) || 'My game', base = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name) ? `${name} game` : name;
    let dir = path.join(GAMES, base);
    for (let n = 2; S.exists(dir); n++) dir = path.join(GAMES, `${base} ${n}`);
    S.mkdir(dir);
    settings.addProject(dir, name);
    game = settings.get().projects.find((x) => x.path === dir);
    setPlace({ path: dir, place: { name: p.name, placeId } });
  }
  return { game: S.hash(game.path), name: game.name, made };
}

module.exports = { state, forPath, GAMES, routes: { POST: { '/api/project/place': setPlace, '/api/games/from-place': fromPlace } } };
