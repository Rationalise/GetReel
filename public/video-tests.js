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
const chooseDownloadFolderButton = document.querySelector('#choose-download-folder');
const folderStatus = document.querySelector('#folder-status');
const form = document.querySelector('#download-form');
const frame = document.querySelector('#download-frame');
const urlInput = form.querySelector('[name="url"]');
const jobIdInput = form.querySelector('[name="jobId"]');
const rows = tests.map(createTestRow);
let progressEvents = null;
let finishActiveTest = null;
let activeJobId = null;
let activeRequestController = null;
let cancelRequested = false;
let running = false;
let selectedDirectory = null;

list.replaceChildren(...rows.map((row) => row.element));
startButton.addEventListener('click', runTests);
cancelButton.addEventListener('click', cancelTests);
chooseDownloadFolderButton.addEventListener('click', chooseDownloadFolder);
if (typeof window.showDirectoryPicker !== 'function') {
  chooseDownloadFolderButton.disabled = true;
  folderStatus.textContent = 'This browser cannot save directly to a chosen folder. Browser settings control duplicate filenames.';
} else {
  folderStatus.textContent = 'Optional: choose a folder to overwrite matching filenames instead of using browser downloads.';
}

window.addEventListener('message', (event) => {
  if (event.origin !== window.location.origin || event.source !== frame.contentWindow || !finishActiveTest || event.data?.jobId !== activeJobId) return;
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

async function chooseDownloadFolder() {
  try {
    selectedDirectory = await window.showDirectoryPicker({ mode: 'readwrite' });
    folderStatus.textContent = `Selected "${selectedDirectory.name}". Existing files with matching names will be overwritten.`;
  } catch (error) {
    if (error.name === 'AbortError') return;
    console.error('Could not access the selected download folder:', error);
    folderStatus.textContent = 'Could not access that folder. Choose another folder and try again.';
  }
}

async function runTests() {
  if (running) return;
  running = true;
  cancelRequested = false;
  startButton.disabled = true;
  cancelButton.hidden = false;
  chooseDownloadFolderButton.disabled = true;
  rows.forEach((row) => setTestRow(row, 'pending', 'Waiting to run.', 0));
  summary.textContent = selectedDirectory
    ? `Testing sites sequentially… saving into "${selectedDirectory.name}".`
    : 'Testing sites sequentially… successful checks will download each video.';

  for (let index = 0; index < tests.length; index += 1) {
    if (cancelRequested) break;
    try {
      await runTest(index);
    } catch (error) {
      console.error('Video site check failed unexpectedly:', error);
      setTestRow(rows[index], 'failed', 'The check could not be completed. The next link will continue.');
    }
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
  chooseDownloadFolderButton.disabled = typeof window.showDirectoryPicker !== 'function';
}

function runTest(index) {
  return new Promise((resolve) => {
    const row = rows[index];
    const test = tests[index];
    const jobId = crypto.randomUUID();
    activeJobId = jobId;
    let settled = false;
    let submitted = false;
    let timeout;
    let events;
    try {
      events = new EventSource(`/api/progress?id=${encodeURIComponent(jobId)}`);
    } catch (error) {
      console.error('Could not open download progress:', error);
      setTestRow(row, 'failed', 'Could not connect to download progress. The next link will continue.');
      resolve();
      return;
    }
    const requestController = new AbortController();
    activeRequestController = requestController;
    progressEvents = events;
    setTestRow(row, 'running', 'Connecting to the downloader…', 0);

    const finish = (state, detail) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      requestController.abort();
      events.close();
      if (progressEvents === events) progressEvents = null;
      if (finishActiveTest === finish) finishActiveTest = null;
      if (activeJobId === jobId) activeJobId = null;
      if (activeRequestController === requestController) activeRequestController = null;
      setTestRow(row, state, detail, state === 'success' ? 100 : row.progress.value);
      resolve();
    };
    finishActiveTest = finish;

    const submitDownload = () => {
      if (submitted || settled || cancelRequested) return;
      submitted = true;
      timeout = setTimeout(() => {
        finish('failed', 'Timed out waiting for the server. The remaining links will continue.');
        frame.src = 'about:blank';
      }, 10 * 60 * 1000);
      if (selectedDirectory) {
        saveToDirectory(test, jobId, selectedDirectory, requestController.signal)
          .then((filename) => finish('success', `Saved ${filename}; matching files are overwritten.`))
          .catch((error) => {
            if (settled) return;
            console.error('Could not save the test video:', error);
            finish('failed', error.message || 'Could not save this video to the selected folder.');
          });
        return;
      }
      urlInput.value = test.url;
      jobIdInput.value = jobId;
      try {
        form.submit();
      } catch (error) {
        console.error('Could not start the test download:', error);
        finish('failed', 'Could not start this download. The remaining links will continue.');
      }
    };

    events.onopen = submitDownload;
    events.onerror = () => {
      if (!submitted) submitDownload();
      else if (events.readyState === EventSource.CLOSED) finish('failed', 'The progress connection closed unexpectedly. The remaining links will continue.');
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
      if (payload.state === 'complete' && !selectedDirectory) finish('success', payload.message || 'Download sent to your browser.');
      if (payload.state === 'error') finish('failed', payload.message || 'The downloader reported an error.');
    };
  });
}

async function saveToDirectory(test, jobId, directory, signal) {
  const response = await fetch('/api/download', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: test.url, jobId }),
    signal
  });
  if (!response.ok) {
    let result;
    try { result = await response.json(); } catch { result = null; }
    throw new Error(result?.error || `The download failed with HTTP ${response.status}.`);
  }
  if (!response.body) throw new Error('The server returned an empty video response.');

  const filename = getDownloadFilename(response.headers.get('Content-Disposition'));
  const file = await directory.getFileHandle(filename, { create: true });
  const writable = await file.createWritable();
  await response.body.pipeTo(writable, { signal });
  return filename;
}

function getDownloadFilename(disposition) {
  const encodedName = disposition?.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  const plainName = disposition?.match(/filename="?([^";]+)"?/i)?.[1];
  let filename = plainName || 'video.mp4';
  if (encodedName) {
    try { filename = decodeURIComponent(encodedName); } catch { filename = plainName || 'video.mp4'; }
  }
  return filename.replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, '_') || 'video.mp4';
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
  if (activeRequestController) activeRequestController.abort();
  if (progressEvents) progressEvents.close();
  frame.src = 'about:blank';
  setTimeout(() => { cancelButton.disabled = false; }, 0);
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
