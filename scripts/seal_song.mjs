// Encrypt a song pack (written by Claude, kept outside the repo) into the app's song
// library: node scripts/seal_song.mjs pack.json   (access word in SONG_KEY)
// Adds or updates the entry in web/data/songs/index.json. Ask the owner for the
// access word; it is never stored in the repository.
import fs from "node:fs";
import { seal, open } from "../web/songs.js";

const [file] = process.argv.slice(2);
const word = process.env.SONG_KEY;
if (!file || !word) { console.error("usage: SONG_KEY=... node scripts/seal_song.mjs pack.json"); process.exit(2); }
const pack = JSON.parse(fs.readFileSync(file, "utf8"));
const bytes = await seal(pack, word);
const back = await open(bytes, word);
if (JSON.stringify(back) !== JSON.stringify(pack)) throw new Error("round trip failed");
const dir = new URL("../web/data/songs/", import.meta.url);
fs.writeFileSync(new URL(`${pack.id}.bin`, dir), bytes);
const idxUrl = new URL("index.json", dir);
const idx = fs.existsSync(idxUrl) ? JSON.parse(fs.readFileSync(idxUrl, "utf8")) : [];
const entry = { id: pack.id, title: pack.title, artist: pack.artist, verses: pack.verses.length, file: `${pack.id}.bin` };
const at = idx.findIndex((e) => e.id === pack.id);
at >= 0 ? (idx[at] = entry) : idx.push(entry);
fs.writeFileSync(idxUrl, JSON.stringify(idx, null, 1) + "\n");
console.log(`sealed ${pack.id}: ${bytes.length} bytes`);
