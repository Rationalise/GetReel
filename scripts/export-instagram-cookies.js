const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { formatNetscapeCookies, hasInstagramSessionCookie } = require('../lib/instagram-cookies');

const repositoryRoot = path.resolve(__dirname, '..');
const profilePath = path.join(repositoryRoot, 'data', 'instagram-browser');
const outputArgument = process.argv[2] || '';
const outputPath = outputArgument ? path.resolve(outputArgument) : '';

function isWithinRepository(candidate) {
  const relative = path.relative(repositoryRoot, candidate);
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

async function main() {
  if (!outputArgument || !path.isAbsolute(outputArgument)) {
    throw new Error('Provide an absolute output path outside the repository.');
  }
  if (isWithinRepository(outputPath)) {
    throw new Error('Choose an output path outside the repository so the session file cannot be committed accidentally.');
  }
  if (fs.existsSync(outputPath)) {
    throw new Error('The output file already exists. Choose a new path; this script will not overwrite files.');
  }

  let context;
  let outputCreated = false;
  try {
    context = await chromium.launchPersistentContext(profilePath, {
      headless: true,
      viewport: { width: 1280, height: 820 }
    });
    const cookies = await context.cookies('https://www.instagram.com');
    if (!cookies.some((cookie) => cookie.name === 'sessionid')) {
      throw new Error('The GetReel browser profile is not signed in to Instagram.');
    }

    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    const outputFd = fs.openSync(outputPath, 'wx', 0o600);
    outputCreated = true;
    try { fs.writeFileSync(outputFd, formatNetscapeCookies(cookies)); }
    finally { fs.closeSync(outputFd); }
    console.log(`Instagram session file exported to: ${outputPath}`);
    console.log('Treat this file like a password. Upload it only as a Render Secret File and delete the local copy afterward.');
  } catch (error) {
    if (outputCreated) fs.rmSync(outputPath, { force: true });
    if (/already in use|existing browser session/i.test(error.message)) {
      throw new Error('The Instagram profile is currently open. Stop GetReel and close its browser window, then retry.');
    }
    throw error;
  } finally {
    if (context) await context.close();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
