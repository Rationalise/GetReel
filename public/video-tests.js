const tests = [
  { site: 'Instagram Reel', url: 'https://www.instagram.com/reels/Dg6JzD9tBMq/' },
  { site: 'YouTube Short', url: 'https://www.youtube.com/shorts/jyeHx8xhy2I' },
  { site: 'YouTube video', url: 'https://www.youtube.com/watch?v=th_i4R6D8ZU' },
  { site: 'Facebook Reel', url: 'https://www.facebook.com/reel/1993314714977944' },
  { site: 'TikTok video', url: 'https://www.tiktok.com/@pawpet05/video/7692097714263182625' }
];

const startButton = document.querySelector('#start-tests');
const cancelButton = document.querySelector('#cancel-tests');
const summary = document.querySelector('#test-summary');
const list = document.querySelector('#video-test-list');
const form = document.querySelector('#download-form');
const frame = document.querySelector('#download-frame');
const urlInput = form.querySelector('[name="url"]');
const jobIdInput = form.querySelector('[name="jobId"]');
const rows = tests.map(createTestRow);
let progressEvents = null;
let finishActiveTest = null;
let cancelRequested = false;
let running = false;

list.replaceChildren(...rows.map((row) => row.element));
startButton.addEventListener('click', runTests);
cancelButton.addEventListener('click', cancelTests);

window.addEventListener('message', (event) => {
  if (event.origin !== window.location.origin || event.source !== frame.contentWindow || !finishActiveTest) return;
  if (event.data?.type === 'reelgrab-download-error') finishActiveTest('failed', event.data.message || 'The download request failed.');
});

function createTestRow(test) {
  const element = document.createElement('li');
  element.className = 'video-test-card';
  const heading = document.createElement('div');
  heading.className = 'video-test-heading';
  const title = document.createElement('h2');
  title.textContent = test.site;
  const status = document.createElement('span');
  status.className = 'video-test-status';
  status.dataset.state = 'pending';
  status.textContent = 'Waiting';
  heading.append(title, status);
  const link = document.createElement('a');
  link.className = 'video-test-url';
  link.href = test.url;
  link.target = '_blank';
  link.rel = 'noopener';
  link.textContent = test.url;
  const detail = document.createElement('p');
  detail.className = 'video-test-detail';
  detail.textContent = 'Not tested yet.';
  const progress = document.createElement('progress');
  progress.className = 'video-test-progress';
  progress.max = 100;
  progress.value = 0;
  progress.hidden = true;
  element.append(heading, link, detail, progress);
  return { element, status, detail, progress };
}

async function runTests() {
  if (running) return;
  running = true;
  cancelRequested = false;
  startButton.disabled = true;
  cancelButton.hidden = false;
  rows.forEach((row) => setTestRow(row, 'pending', 'Waiting to run.', 0));
  summary.textContent = 'Testing sites sequentially… successful checks will download each video.';

  for (let index = 0; index < tests.length; index += 1) {
    if (cancelRequested) break;
    await runTest(index);
    if (!cancelRequested && index < tests.length - 1) await delay(350);
  }

  const successCount = rows.filter((row) => row.status.dataset.state === 'success').length;
  const failedCount = rows.filter((row) => row.status.dataset.state === 'failed').length;
  if (cancelRequested) {
    summary.textContent = `Test run cancelled. ${successCount} downloaded, ${failedCount} failed.`;
  } else {
    summary.textContent = `Finished: ${successCount} downloaded, ${failedCount} failed.`;
  }
  running = false;
  startButton.disabled = false;
  cancelButton.hidden = true;
}

function runTest(index) {
  return new Promise((resolve) => {
    const row = rows[index];
    const test = tests[index];
    const jobId = crypto.randomUUID();
    let settled = false;
    let submitted = false;
    let timeout;
    const events = new EventSource(`/api/progress?id=${encodeURIComponent(jobId)}`);
    progressEvents = events;
    setTestRow(row, 'running', 'Connecting to the downloader…', 0);

    const finish = (state, detail) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      events.close();
      if (progressEvents === events) progressEvents = null;
      if (finishActiveTest === finish) finishActiveTest = null;
      setTestRow(row, state, detail, state === 'success' ? 100 : row.progress.value);
      resolve();
    };
    finishActiveTest = finish;

    const submitDownload = () => {
      if (submitted || settled || cancelRequested) return;
      submitted = true;
      urlInput.value = test.url;
      jobIdInput.value = jobId;
      form.submit();
      timeout = setTimeout(() => {
        finish('failed', 'Timed out waiting for the server. The remaining links will continue.');
        frame.src = 'about:blank';
      }, 10 * 60 * 1000);
    };

    events.onopen = submitDownload;
    events.onerror = () => {
      if (!submitted) submitDownload();
    };
    events.onmessage = (event) => {
      let payload;
      try { payload = JSON.parse(event.data); } catch { return; }
      if (payload.state === 'connected') return;
      if (payload.state === 'preparing') {
        setTestRow(row, 'running', payload.message || 'Getting the video ready…');
        return;
      }
      if (payload.state === 'downloading') {
        const percent = Math.max(0, Math.min(100, Number(payload.percent) || 0));
        const transfer = [payload.speed, payload.eta && `ETA ${payload.eta}`].filter(Boolean).join(' · ');
        setTestRow(row, 'running', `${Math.round(percent)}%${transfer ? ` · ${transfer}` : ''}`, percent);
        return;
      }
      if (payload.state === 'complete') finish('success', payload.message || 'Download sent to your browser.');
      if (payload.state === 'error') finish('failed', payload.message || 'The downloader reported an error.');
    };
  });
}

function setTestRow(row, state, detail, percent) {
  const labels = { pending: 'Waiting', running: 'Checking', success: 'Downloaded', failed: 'Failed', cancelled: 'Cancelled' };
  row.status.dataset.state = state;
  row.status.textContent = labels[state] || state;
  row.detail.textContent = detail;
  row.progress.hidden = state !== 'running';
  if (percent !== undefined) row.progress.value = percent;
}

function cancelTests() {
  if (!running) return;
  cancelRequested = true;
  cancelButton.disabled = true;
  summary.textContent = 'Cancelling after the current request stops…';
  if (finishActiveTest) finishActiveTest('cancelled', 'Cancelled by you.');
  if (progressEvents) progressEvents.close();
  frame.src = 'about:blank';
  setTimeout(() => { cancelButton.disabled = false; }, 0);
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
