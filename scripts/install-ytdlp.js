const { createHash } = require('node:crypto');
const { chmod, mkdir, rename, rm, writeFile } = require('node:fs/promises');
const path = require('node:path');

const releaseBase = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download';

function getReleaseAsset() {
  if (process.platform === 'linux' && process.arch === 'x64') return 'yt-dlp_linux';
  if (process.platform === 'linux' && process.arch === 'arm64') return 'yt-dlp_linux_aarch64';
  if (process.platform === 'win32' && process.arch === 'x64') return 'yt-dlp.exe';
  if (process.platform === 'win32' && process.arch === 'arm64') return 'yt-dlp_arm64.exe';
  if (process.platform === 'darwin' && ['x64', 'arm64'].includes(process.arch)) return 'yt-dlp_macos';
  return null;
}

async function download(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(120000) });
  if (!response.ok) throw new Error(`Download failed (${response.status}): ${url}`);
  return Buffer.from(await response.arrayBuffer());
}

async function install() {
  const asset = getReleaseAsset();
  if (!asset) {
    console.warn(`Skipping bundled yt-dlp: unsupported platform ${process.platform}/${process.arch}. Install yt-dlp on PATH or set YTDLP_PATH.`);
    return;
  }

  console.log(`Installing the official yt-dlp binary for ${process.platform}/${process.arch}…`);
  const [binary, checksumFile] = await Promise.all([
    download(`${releaseBase}/${asset}`),
    download(`${releaseBase}/SHA2-256SUMS`)
  ]);
  const checksumLine = checksumFile.toString('utf8').split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.endsWith(` ${asset}`) || line.endsWith(` *${asset}`));
  const expected = checksumLine?.match(/^([a-f\d]{64})\s+\*?(.+)$/i)?.[1];
  if (!expected) throw new Error(`No official SHA-256 checksum was published for ${asset}.`);

  const actual = createHash('sha256').update(binary).digest('hex');
  if (actual.toLowerCase() !== expected.toLowerCase()) {
    throw new Error(`SHA-256 verification failed for ${asset}; the downloaded binary was discarded.`);
  }

  const binDir = path.join(__dirname, '..', 'bin');
  const target = path.join(binDir, process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp');
  const temporary = `${target}.download`;
  await mkdir(binDir, { recursive: true });
  await writeFile(temporary, binary);
  if (process.platform !== 'win32') await chmod(temporary, 0o755);
  await rm(target, { force: true });
  await rename(temporary, target);
  console.log(`Installed yt-dlp at ${target}`);
}

install().catch((error) => {
  console.error(`yt-dlp installation failed: ${error.message}`);
  process.exitCode = 1;
});
