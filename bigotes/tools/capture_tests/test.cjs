const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
const assert = require('node:assert/strict');
const os = require('node:os');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'eth-native-capture-'));
fs.mkdirSync(root, { recursive: true });
assert(process.env.CAPTURE_DRIVER, 'Set CAPTURE_DRIVER to the compiled capture test driver');
const driver = path.resolve(process.env.CAPTURE_DRIVER);
function run(exe, args) {
  const result = cp.spawnSync(exe, args, { encoding: 'utf8', windowsHide: true, timeout: 30000, maxBuffer: 16 * 1024 * 1024 });
  assert.equal(result.status, 0, `${exe}: ${result.stderr}`);
  return result.stdout;
}
function probe(file) {
  return JSON.parse(run('ffprobe', ['-v', 'error', '-show_packets', '-show_data_hash', 'sha256', '-show_format', '-show_streams', '-of', 'json', file]));
}
function streams(value) {
  return value.streams.map(stream => ({ codec: stream.codec_name, packets: value.packets.filter(p => p.stream_index === stream.index).map(p => ({ hash: p.data_hash, pts: p.pts_time, duration: p.duration_time })) }));
}
const metadata = JSON.stringify({ session_player: 'Player', minecraft_uuid: 'uuid', instance_id: 'example' });
for (const name of ['mp4', 'faststart.mp4', 'mov', 'mkv', 'webm']) {
  const original = path.join(root, `original.${name}`);
  const tagged = path.join(root, `tagged.${name}`);
  const webm = name === 'webm';
  run('ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=16x16:r=2', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', '1', '-c:v', webm ? 'libvpx' : 'libx264', '-c:a', webm ? 'libopus' : 'aac', '-metadata', 'title=Keep this title', ...(name === 'faststart.mp4' ? ['-movflags', '+faststart'] : []), original]);
  const before = fs.readFileSync(original);
  run(driver, [original, tagged, 'Player', metadata]);
  assert.deepEqual(fs.readFileSync(original), before, 'Source was changed');
  const input = probe(original), output = probe(tagged);
  assert.deepEqual(streams(output), streams(input), `${name}: media packets or timestamps changed`);
  const tags = Object.fromEntries(Object.entries(output.format.tags).map(([key, value]) => [key.toLowerCase(), value]));
  assert.equal(tags.artist, 'Player');
  assert.equal(tags.comment, metadata);
  assert.equal(tags.title, 'Keep this title');
  const repeat = path.join(root, `retagged.${name}`);
  run(driver, [tagged, repeat, 'Other', JSON.stringify({ session_player: 'Other' })]);
  const retagged = probe(repeat);
  assert.deepEqual(streams(retagged), streams(input));
  assert.equal(Object.entries(retagged.format.tags).find(([key]) => key.toLowerCase() === 'artist')[1], 'Other');
  // Existing output must never be overwritten.
  const failure = cp.spawnSync(driver, [original, tagged, 'Wrong', '{}'], { windowsHide: true });
  assert.notEqual(failure.status, 0);
  assert.deepEqual(fs.readFileSync(original), before);
  console.log(`PASS ${name}: source, packet hashes, timestamps, original tags, new tags, repeated writes, exclusive output`);
}
const invalid = path.join(root, 'invalid.mp4'), absent = path.join(root, 'invalid-output.mp4');
fs.writeFileSync(invalid, Buffer.from('not a video'));
assert.notEqual(cp.spawnSync(driver, [invalid, absent, 'Player', '{}'], { windowsHide: true }).status, 0);
assert.equal(fs.existsSync(absent), false);
console.log('PASS invalid input leaves no output');
const fragmented = path.join(root, 'fragmented.mp4');
run('ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=16x16:r=2', '-t', '1', '-c:v', 'libx264', '-movflags', '+frag_keyframe+empty_moov', fragmented]);
assert.notEqual(cp.spawnSync(driver, [fragmented, absent, 'Player', '{}'], { windowsHide: true }).status, 0);
assert.equal(fs.existsSync(absent), false);
console.log('PASS fragmented MP4 is refused without modifying the original');
if (process.env.CAPTURE_CLI) {
  const cli = path.resolve(process.env.CAPTURE_CLI);
  assert.equal(run(cli, ['--capture-capabilities']).trim(), 'ETH_CAPTURE_METADATA_V1 mp4 mov mkv webm');
  const unicode = path.join(root, 'Capturas José');
  fs.mkdirSync(unicode);
  const original = path.join(unicode, 'juego.mp4');
  const output = path.join(unicode, 'salida.mp4');
  const description = path.join(unicode, 'metadatos.json');
  const json = JSON.stringify({ session_player: 'José', minecraft_uuid: 'uuid', instance_id: 'instance' });
  fs.copyFileSync(path.join(root, 'original.mp4'), original);
  fs.writeFileSync(description, json);
  run(cli, ['--tag-capture', original, output, 'José', description]);
  const tags = probe(output).format.tags;
  assert.equal(tags.artist, 'José');
  assert.equal(tags.comment, json);
  console.log('PASS production CLI capability probe, UTF-8 metadata, Unicode paths/player');
}
