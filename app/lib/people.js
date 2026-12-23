// People (profiles) in Orbit: who uses this PC, what they like, and whose sign-ins each app uses.
//  - The owner's sign-ins live where they always did: data\apps\...
//  - Family members use the owner's accounts, except for the apps they choose to sign into themselves.
//  - Everyone else signs into their own accounts (or skips). Their sign-ins live in data\people\<id>\apps\...
// Nothing is ever signed out: choosing your own account just keeps a separate sign-in folder for you.
const fs = require('fs');
const path = require('path');
const { writeJson, readJson } = require('./safe');

// Apps that have their own sign-in. apps: the TV & Video tiles that use it.
const SERVICES = [
  { id: 'netflix', title: 'Netflix', apps: ['netflix'], signin: 'https://www.netflix.com/login', feeds: ['netflix'] },
  { id: 'youtube', title: 'YouTube', apps: ['youtube'], tip: 'YouTube opens in TV mode: choose Sign in, then follow the code on your phone at yt.be/activate', feeds: ['youtube-subs', 'youtube-history'] },
  { id: 'youtube-music', title: 'YouTube Music', apps: ['youtube-music'], music: 'yt' },
  { id: 'apple-music', title: 'Apple Music', apps: ['apple-music'], music: 'apple' },
  { id: 'spotify', title: 'Spotify', apps: ['spotify'], music: 'spotify' },
  { id: 'wetv', title: 'WeTV', apps: ['wetv'], signin: 'https://wetv.vip/en' },
  { id: 'crunchyroll', title: 'Crunchyroll', apps: ['crunchyroll'], signin: 'https://www.crunchyroll.com/login', feeds: ['crunchyroll'] },
];
// What someone can say they like (setup and Profiles). The Home screen puts these first for them.
const LIKES = [
  { id: 'games', title: 'Games', icon: '🎮' }, { id: 'music', title: 'Music', icon: '🎵' },
  { id: 'netflix', title: 'Netflix', icon: '🎬' }, { id: 'youtube', title: 'YouTube', icon: '▶️' },
  { id: 'wetv', title: 'WeTV', icon: '📺' }, { id: 'crunchyroll', title: 'Anime', icon: '🍥' },
  { id: 'learn', title: 'Learning', icon: '🎓' }, { id: 'trading', title: 'Trading', icon: '📈' },
];
const AVATARS = ['🦊', '🐼', '🦁', '🐯', '🐸', '🐙', '🦄', '🐲', '🐺', '🐱', '🐶', '🐧', '🌸', '⭐', '🚀', '👑'];
const COLORS = ['#4a7dff', '#ff4f8b', '#2ecc71', '#f5b041', '#a66bff', '#1fc8db', '#ff7a45', '#e5e7eb'];

module.exports = function people({ DATA, readCfg, writeCfg, log }) {
  const USAGE = path.join(DATA, 'people-usage.json');
  const usage = readJson(USAGE, {});
  const saveUsage = () => { try { writeJson(USAGE, usage); } catch {} };

  const list = () => (readCfg().people || []);
  const owner = () => list().find(p => p.owner) || list()[0] || null;
  const get = id => list().find(p => p.id === id) || null;
  function current() { const c = readCfg(); return get(c.activePerson) || owner(); }
  const slug = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'person';

  // Whose account an app uses for this person: 'owner' or 'own'
  function accountOf(p, serviceId) {
    if (!p || p.owner) return 'owner';
    const a = (p.accounts || {})[serviceId];
    if (a) return a;
    return p.family ? 'owner' : 'own';
  }
  const service = appId => SERVICES.find(s => s.apps.includes(appId));
  const personRoot = p => path.join(DATA, 'people', p.id);
  // The data folder whose apps\ holds the sign-in this person uses for a service (the owner's = DATA itself)
  function rootFor(p, serviceId) { return accountOf(p, serviceId) === 'own' ? personRoot(p) : DATA; }
  // Sign-in folder for a TV & Video app
  function appDir(app, p = current()) {
    const s = service(app.id);
    const root = s && p ? rootFor(p, s.id) : DATA;
    return path.join(root, 'apps', app.profile || app.id);
  }

  function save(input) {
    const c = readCfg(); c.people = c.people || [];
    const name = String(input.name || '').trim().slice(0, 30);
    if (!name) return { ok: false, error: 'Give the profile a name.' };
    let p = input.id ? c.people.find(x => x.id === input.id) : null;
    if (!p && c.people.some(x => x.name.toLowerCase() === name.toLowerCase())) return { ok: false, error: `There's already a profile called ${name}.` };
    const first = !c.people.length;
    if (!p) {
      let id = slug(name); while (c.people.some(x => x.id === id)) id += '-2';
      p = { id, created: Date.now() }; c.people.push(p);
    }
    p.name = name;
    p.avatar = input.avatar || p.avatar || AVATARS[c.people.length % AVATARS.length];
    p.color = input.color || p.color || COLORS[(c.people.length - 1) % COLORS.length];
    p.owner = first || (input.owner !== undefined ? !!input.owner : !!p.owner);
    if (p.owner) for (const x of c.people) if (x !== p && x.owner && input.owner) x.owner = false;   // one main owner
    if (!c.people.some(x => x.owner)) p.owner = true;
    p.family = p.owner ? true : (input.family !== undefined ? !!input.family : !!p.family);
    if (Array.isArray(input.likes)) p.likes = input.likes.filter(l => LIKES.some(x => x.id === l));
    p.likes = p.likes || [];
    if (input.accounts && typeof input.accounts === 'object') {
      p.accounts = {};
      for (const s of SERVICES) { const v = input.accounts[s.id]; if (v === 'own' || v === 'owner') p.accounts[s.id] = v; }
    }
    if (!p.family && !p.owner) p.accounts = Object.fromEntries(SERVICES.map(s => [s.id, 'own']));   // not family: always their own
    p.voice = input.voice !== undefined ? String(input.voice || '').trim() : (p.voice || name);
    if (!c.activePerson) c.activePerson = p.id;
    writeCfg(c);
    if (!p.owner) fs.mkdirSync(path.join(personRoot(p), 'apps'), { recursive: true });
    log('profile saved', p.id, p.owner ? 'owner' : p.family ? 'family' : 'other');
    return { ok: true, person: p };
  }

  function remove(id) {
    const c = readCfg(), p = (c.people || []).find(x => x.id === id);
    if (!p) return { ok: false, error: 'No such profile.' };
    if (p.owner) return { ok: false, error: "The owner's profile can't be removed. Make someone else the owner first." };
    c.people = c.people.filter(x => x !== p);
    if (c.activePerson === id) c.activePerson = (c.people.find(x => x.owner) || {}).id || null;
    writeCfg(c);
    // their own sign-ins go with the profile (the owner's are never touched)
    try { fs.rmSync(personRoot(p), { recursive: true, force: true }); } catch (e) { log('profile folder not removed', e.message); }
    delete usage[id]; saveUsage();
    log('profile removed', id);
    return { ok: true };
  }

  // Switch by id, or by a voice name ("Nat")
  function find({ id, voice, name }) {
    if (id) return get(id);
    const v = String(voice || name || '').trim().toLowerCase();
    if (!v) return null;
    return list().find(p => (p.voice || '').toLowerCase() === v) || list().find(p => p.name.toLowerCase() === v)
      || list().find(p => p.name.toLowerCase().startsWith(v) || v.startsWith(p.name.toLowerCase())) || null;
  }
  function setActive(p) {
    const c = readCfg();
    if (!p || c.activePerson === p.id) return false;
    c.activePerson = p.id; writeCfg(c);
    log('profile switched to', p.id);
    return true;
  }

  // What each person opens, so their Home keeps adjusting: counts per Home row kind
  function noteUse(kind) {
    const p = current(); if (!p || !kind) return;
    const u = usage[p.id] = usage[p.id] || {};
    u[kind] = (u[kind] || 0) + 1;
    saveUsage();
  }
  const usageOf = id => usage[id] || {};

  function view() {
    const cur = current();
    return { people: list(), active: cur ? cur.id : null, services: SERVICES.map(({ id, title, music, tip }) => ({ id, title, music: !!music, tip: tip || '' })),
      likes: LIKES, avatars: AVATARS, colors: COLORS, usage: cur ? usageOf(cur.id) : {},
      accounts: cur ? Object.fromEntries(SERVICES.map(s => [s.id, accountOf(cur, s.id)])) : {} };
  }

  return { SERVICES, LIKES, list, get, owner, current, accountOf, rootFor, personRoot, appDir, service, save, remove, find, setActive, noteUse, usageOf, view };
};
module.exports.SERVICES = SERVICES;
