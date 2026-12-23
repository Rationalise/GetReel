const form = document.querySelector('#download');
const input = document.querySelector('#video-url');
const message = document.querySelector('#form-message');
const frame = document.querySelector('#download-frame');
const downloadForm = document.querySelector('#queue-download-form');
const downloadUrlInput = document.querySelector('#download-url');
const jobIdInput = document.querySelector('#job-id');
const clearButton = document.querySelector('#clear-button');
const progressPanel = document.querySelector('#progress-panel');
const progressLabel = document.querySelector('#progress-label');
const progressPercent = document.querySelector('#progress-percent');
const progressTrack = document.querySelector('#progress-track');
const progressFill = document.querySelector('#progress-fill');
const progressDetail = document.querySelector('#progress-detail');
const submitButton = form.querySelector('.submit-button');
const themeButton = document.querySelector('#theme-toggle');
const themeIcon = document.querySelector('#theme-icon');
const themeLabel = document.querySelector('#theme-label');
const queuePanel = document.querySelector('#download-queue');
const queueList = document.querySelector('#queue-list');
const queueCount = document.querySelector('#queue-count');
const clearFinishedButton = document.querySelector('#clear-finished');
const advertiseLink = document.querySelector('#advertise-link');
const queueItems = [];
const pendingAnalyticsEvents = [];
let progressEvents = null;
let queueRunning = false;
let activeQueueItem = null;
let activeJobId = null;
let activeFinish = null;

document.querySelector('#year').textContent = new Date().getFullYear();

advertiseLink.addEventListener('click', () => trackAnalyticsEvent('advertise_click'));
fetch('/api/config')
  .then((response) => {
    if (!response.ok) throw new Error('Homepage configuration request failed.');
    return response.json();
  })
  .then((config) => {
    advertiseLink.hidden = !config.mainPageAdsEnabled;
    if (config.analyticsMeasurementId) initializeAnalytics(config.analyticsMeasurementId);
    if (config.visitorCounterEnabled) updateVisitorCount();
  })
  .catch((error) => console.error('Could not load homepage configuration:', error));

applyTheme(document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');
themeButton.addEventListener('click', () => {
  applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark', true);
});

input.addEventListener('input', updateClearButton);
clearButton.addEventListener('click', () => {
  input.value = '';
  updateClearButton();
  setMessage('');
  input.focus();
});
updateClearButton();
clearFinishedButton.addEventListener('click', clearFinishedItems);

document.querySelector('#paste-button').addEventListener('click', async () => {
  try {
    const clipboardText = await navigator.clipboard.readText();
    if (!clipboardText) throw new Error('empty');
    input.value = clipboardText.trim();
    updateClearButton();
    input.focus();
    setMessage('Link pasted. Ready to download.', true);
  } catch {
    input.focus();
    setMessage('Tap and hold the box to paste your link.');
  }
});

form.addEventListener('submit', (event) => {
  event.preventDefault();
  if (!input.value.trim()) {
    setMessage('Paste a video link to get started.');
    input.focus();
    return;
  }
  if (!input.checkValidity()) {
    input.reportValidity();
    return;
  }

  trackAnalyticsEvent('download_click');
  const item = {
    url: input.value.trim(),
    status: 'queued',
    detail: 'Waiting in queue.',
    progress: null,
    row: createQueueRow()
  };
  item.row.remove.addEventListener('click', () => removeQueuedItem(item));
  queueItems.push(item);
  queueList.append(item.row.element);
  updateQueueItem(item);
  updateQueueSummary();
  input.value = '';
  updateClearButton();
  input.focus();
  setMessage('Added to the download queue.', true);
  startQueue();
});

window.addEventListener('message', (event) => {
  if (event.origin !== window.location.origin || event.source !== frame.contentWindow) return;
  if (event.data?.type !== 'reelgrab-download-error' || event.data.jobId !== activeJobId) return;
  if (activeQueueItem) finishActiveItem('failed', event.data.message || 'The download could not be started.');
});

function applyTheme(theme, save = false) {
  const isDark = theme === 'dark';
  document.documentElement.dataset.theme = isDark ? 'dark' : 'light';
  themeButton.setAttribute('aria-pressed', String(isDark));
  themeButton.setAttribute('aria-label', `Switch to ${isDark ? 'light' : 'dark'} mode`);
  themeIcon.textContent = isDark ? '☀' : '☾';
  themeLabel.textContent = isDark ? 'Light mode' : 'Dark mode';
  document.querySelector('meta[name="theme-color"]').content = isDark ? '#171627' : '#f7f6f2';
  if (save) {
    try {
      localStorage.setItem('getreel-theme', isDark ? 'dark' : 'light');
    } catch (error) {
      console.error('Could not save the theme preference:', error);
      setMessage('Theme changed, but this browser could not save your preference.');
    }
  }
}

function initializeAnalytics(measurementId) {
  if (!/^G-[A-Z\d]+$/i.test(measurementId)) {
    console.error('The configured Google Analytics measurement ID is invalid.');
    return;
  }

  const script = document.createElement('script');
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(measurementId)}`;
  script.addEventListener('error', () => console.error('Could not load the Google Analytics tag.'));
  document.head.append(script);

  window.dataLayer = window.dataLayer || [];
  window.gtag = function () {
    window.dataLayer.push(arguments);
  };
  window.gtag('js', new Date());
  window.gtag('config', measurementId, {
    send_page_view: false,
    allow_google_signals: false,
    allow_ad_personalization_signals: false
  });
  window.gtag('event', 'page_view', {
    page_location: `${window.location.origin}${window.location.pathname}`,
    page_referrer: ''
  });
  pendingAnalyticsEvents.splice(0).forEach((eventName) => window.gtag('event', eventName));
}

function trackAnalyticsEvent(eventName) {
  if (typeof window.gtag === 'function') {
    window.gtag('event', eventName);
    return;
  }
  pendingAnalyticsEvents.push(eventName);
}

function updateVisitorCount() {
  fetch('/api/visitor-count', { method: 'POST' })
    .then((response) => {
      if (!response.ok) throw new Error(`Visitor counter request failed (${response.status}).`);
      return response.json();
    })
    .then(({ visits }) => {
      if (!Number.isSafeInteger(visits) || visits < 0) throw new Error('Visitor counter returned an invalid value.');
      document.querySelector('#visitor-count').textContent = new Intl.NumberFormat().format(visits);
      document.querySelector('#visitor-counter').hidden = false;
    })
    .catch((error) => console.error('Could not update visitor count:', error));
}

function createQueueRow() {
  const element = document.createElement('li');
  element.className = 'queue-item';

  const main = document.createElement('div');
  main.className = 'queue-item-main';

  const title = document.createElement('span');
  title.className = 'queue-item-title';
  main.append(title);

  const url = document.createElement('span');
  url.className = 'queue-item-url';
  main.append(url);

  const detail = document.createElement('p');
  detail.className = 'queue-item-detail';
  main.append(detail);

  const side = document.createElement('div');
  side.className = 'queue-item-side';

  const status = document.createElement('span');
  status.className = 'queue-item-status';
  side.append(status);

  const progress = document.createElement('progress');
  progress.className = 'queue-item-progress';
  progress.max = 100;
  progress.hidden = true;
  side.append(progress);

  const remove = document.createElement('button');
  remove.className = 'queue-item-remove';
  remove.type = 'button';
  remove.textContent = 'Remove';
  side.append(remove);

  element.append(main, side);
  return { element, title, url, detail, status, progress, remove };
}

function updateQueueItem(item) {
  const labels = {
    queued: 'Queued',
    preparing: 'Preparing',
    downloading: 'Downloading',
    complete: 'Downloaded',
    failed: 'Failed'
  };
  item.row.title.textContent = getSiteName(item.url);
  item.row.url.textContent = item.url;
  item.row.detail.textContent = item.detail;
  item.row.status.textContent = labels[item.status];
  item.row.status.dataset.state = item.status;
  item.row.progress.hidden = item.status !== 'downloading';
  if (item.status === 'downloading' && Number.isFinite(item.progress)) {
    item.row.progress.value = item.progress;
  }
  item.row.remove.hidden = item.status !== 'queued';
}

function getSiteName(value) {
  try {
    const host = new URL(value).hostname.replace(/^www\./, '');
    if (host.endsWith('instagram.com')) return 'Instagram';
    if (host.endsWith('youtube.com') || host === 'youtu.be') return 'YouTube';
    if (host.endsWith('facebook.com') || host === 'fb.watch') return 'Facebook';
    if (host.endsWith('tiktok.com')) return 'TikTok';
    return host;
  } catch {
    return 'Video link';
  }
}

function updateQueueSummary() {
  const waiting = queueItems.filter((item) => item.status === 'queued').length;
  const active = queueItems.filter((item) => item.status === 'preparing' || item.status === 'downloading').length;
  queuePanel.hidden = queueItems.length === 0;
  queueCount.textContent = `${queueItems.length} ${queueItems.length === 1 ? 'video' : 'videos'}${waiting ? ` · ${waiting} waiting` : ''}${active ? ` · ${active} active` : ''}`;
  clearFinishedButton.disabled = !queueItems.some((item) => item.status === 'complete' || item.status === 'failed');
}

function removeQueuedItem(item) {
  if (item.status !== 'queued') return;
  const index = queueItems.indexOf(item);
  if (index === -1) return;
  queueItems.splice(index, 1);
  item.row.element.remove();
  updateQueueSummary();
}

function clearFinishedItems() {
  for (let index = queueItems.length - 1; index >= 0; index -= 1) {
    const item = queueItems[index];
    if (item.status !== 'complete' && item.status !== 'failed') continue;
    item.row.element.remove();
    queueItems.splice(index, 1);
  }
  updateQueueSummary();
}

function startQueue() {
  if (queueRunning) return;
  queueRunning = true;
  updateSubmitButton();
  void drainQueue();
}

async function drainQueue() {
  try {
    let item;
    while ((item = queueItems.find((queuedItem) => queuedItem.status === 'queued'))) {
      activeQueueItem = item;
      item.status = 'preparing';
      item.detail = 'Getting the video ready…';
      updateQueueItem(item);
      updateQueueSummary();
      try {
        await downloadQueueItem(item);
      } catch (error) {
        console.error('Could not run a queued download:', error);
        finishActiveItem('failed', 'The download could not be started. Please try again.');
      }
      activeQueueItem = null;
    }
  } finally {
    queueRunning = false;
    activeQueueItem = null;
    updateSubmitButton();
    updateQueueSummary();
    const downloaded = queueItems.filter((item) => item.status === 'complete').length;
    const failed = queueItems.filter((item) => item.status === 'failed').length;
    const summary = `Queue finished: ${downloaded} downloaded, ${failed} failed.`;
    setMessage(summary, failed === 0);
  }
}

function updateSubmitButton() {
  submitButton.innerHTML = queueRunning
    ? 'Add to queue <span aria-hidden="true">＋</span>'
    : 'Download video <span aria-hidden="true">↓</span>';
}

function downloadQueueItem(item) {
  return new Promise((resolve) => {
    const jobId = crypto.randomUUID();
    activeJobId = jobId;
    downloadUrlInput.value = item.url;
    jobIdInput.value = jobId;
    progressPanel.hidden = false;
    progressLabel.textContent = 'Getting the video ready…';
    progressPercent.textContent = '';
    progressDetail.textContent = 'The download will start as soon as the video is ready.';
    resetProgress();
    item.detail = 'Getting the video ready…';
    updateQueueItem(item);
    let submitted = false;
    let finished = false;
    let timeout;
    const finish = (status, detail) => {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      if (progressEvents) progressEvents.close();
      progressEvents = null;
      activeJobId = null;
      activeFinish = null;
      item.status = status;
      item.detail = detail;
      updateQueueItem(item);
      updateQueueSummary();
      if (status === 'complete') {
        progressLabel.textContent = 'Download complete';
        progressPercent.textContent = '100%';
        progressFill.classList.remove('indeterminate');
        progressFill.style.width = '100%';
        progressTrack.setAttribute('aria-valuenow', '100');
        progressDetail.textContent = 'Check your browser downloads.';
      } else {
        progressLabel.textContent = 'Download failed';
        progressPercent.textContent = '';
        progressFill.classList.remove('indeterminate');
        progressFill.style.width = '0';
        progressTrack.removeAttribute('aria-valuenow');
        progressDetail.textContent = detail;
      }
      resolve();
    };
    activeFinish = finish;
    const submitDownload = () => {
      if (submitted || finished) return;
      submitted = true;
      try {
        downloadForm.submit();
      } catch (error) {
        console.error('Could not submit the queued download:', error);
        finish('failed', 'Could not start the download. Please refresh and try again.');
        return;
      }
      timeout = setTimeout(() => {
        finish('failed', 'The download took too long to respond. Please try again.');
        frame.src = 'about:blank';
      }, 10 * 60 * 1000);
    };

    try {
      progressEvents = new EventSource(`/api/progress?id=${encodeURIComponent(jobId)}`);
      progressEvents.onopen = submitDownload;
      progressEvents.onerror = submitDownload;
      progressEvents.onmessage = (event) => {
        let progress;
        try { progress = JSON.parse(event.data); } catch { return; }
        if (progress.state === 'connected') return;
        if (progress.state === 'preparing') {
          progressLabel.textContent = 'Getting the video ready…';
          item.detail = progress.message || 'Getting the video ready…';
          updateQueueItem(item);
          return;
        }
        if (progress.state === 'downloading') {
          const percent = Math.max(0, Math.min(100, Number(progress.percent) || 0));
          item.status = 'downloading';
          item.progress = percent;
          item.detail = [progress.speed, progress.eta && `about ${progress.eta} left`].filter(Boolean).join(' · ');
          updateQueueItem(item);
          updateQueueSummary();
          progressLabel.textContent = 'Downloading video…';
          progressPercent.textContent = `${Math.round(percent)}%`;
          progressFill.classList.remove('indeterminate');
          progressFill.style.width = `${percent}%`;
          progressTrack.setAttribute('aria-valuenow', String(Math.round(percent)));
          progressDetail.textContent = item.detail;
          return;
        }
        if (progress.state === 'complete') {
          finish('complete', 'Check your browser downloads.');
          return;
        }
        if (progress.state === 'error') finish('failed', progress.message || 'The video could not be downloaded.');
      };
    } catch (error) {
      console.error('Could not connect to download progress:', error);
      finish('failed', 'Could not start the download. Please refresh and try again.');
      return;
    }
  });
}

function finishActiveItem(status, detail) {
  if (!activeQueueItem) return;
  if (activeFinish) {
    activeFinish(status, detail);
    return;
  }
  const item = activeQueueItem;
  item.status = status;
  item.detail = detail;
  updateQueueItem(item);
  updateQueueSummary();
  progressLabel.textContent = status === 'complete' ? 'Download complete' : 'Download failed';
  progressDetail.textContent = detail;
  if (status === 'complete') {
    progressPercent.textContent = '100%';
    progressFill.classList.remove('indeterminate');
    progressFill.style.width = '100%';
    progressTrack.setAttribute('aria-valuenow', '100');
  } else {
    progressPercent.textContent = '';
    progressFill.classList.remove('indeterminate');
    progressFill.style.width = '0';
    progressTrack.removeAttribute('aria-valuenow');
  }
}

function setMessage(text, success = false) {
  message.textContent = text;
  message.classList.toggle('success', success);
}

function updateClearButton() {
  clearButton.hidden = !input.value;
}

function resetProgress() {
  progressFill.classList.remove('indeterminate');
  progressFill.style.width = '0';
  progressTrack.removeAttribute('aria-valuenow');
  void progressFill.offsetWidth;
  progressFill.style.removeProperty('width');
  progressFill.classList.add('indeterminate');
}
