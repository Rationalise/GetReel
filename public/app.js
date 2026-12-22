const form = document.querySelector('#download');
const input = document.querySelector('#video-url');
const message = document.querySelector('#form-message');
const frame = document.querySelector('#download-frame');
const jobIdInput = document.querySelector('#job-id');
const clearButton = document.querySelector('#clear-button');
const progressPanel = document.querySelector('#progress-panel');
const progressLabel = document.querySelector('#progress-label');
const progressPercent = document.querySelector('#progress-percent');
const progressTrack = document.querySelector('#progress-track');
const progressFill = document.querySelector('#progress-fill');
const progressDetail = document.querySelector('#progress-detail');
const submitButton = form.querySelector('.submit-button');
const instagramLoginButton = document.querySelector('#instagram-login');
let progressEvents = null;

document.querySelector('#year').textContent = new Date().getFullYear();

input.addEventListener('input', updateClearButton);
clearButton.addEventListener('click', () => {
  input.value = '';
  updateClearButton();
  setMessage('');
  input.focus();
});
updateClearButton();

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

fetch('/api/config')
  .then((response) => {
    if (!response.ok) throw new Error(`Instagram login availability returned HTTP ${response.status}`);
    return response.json();
  })
  .then((config) => {
    instagramLoginButton.hidden = config.instagramLoginAvailable !== true;
  })
  .catch((error) => {
    console.error('Could not load Instagram login availability:', error);
    instagramLoginButton.hidden = true;
  });

instagramLoginButton.addEventListener('click', async () => {
  try {
    const response = await fetch('/api/instagram/login');
    if (!response.ok) throw new Error();
    setMessage('Instagram sign-in window opened. Complete login, then try the reel again.');
  } catch {
    setMessage('Instagram sign-in is only available when GetReel is running locally.');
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
  if (progressEvents) progressEvents.close();
  progressPanel.hidden = false;
  message.textContent = '';
  progressLabel.textContent = 'Getting the video ready…';
  progressPercent.textContent = '';
  progressDetail.textContent = 'The download will start as soon as the video is ready.';
  resetProgress();
  submitButton.disabled = true;
  submitButton.textContent = 'Preparing download…';

  const jobId = crypto.randomUUID();
  jobIdInput.value = jobId;
  progressEvents = new EventSource(`/api/progress?id=${encodeURIComponent(jobId)}`);
  let submitted = false;
  const submitDownload = () => {
    if (submitted) return;
    submitted = true;
    form.submit();
  };
  progressEvents.onopen = submitDownload;
  progressEvents.onerror = () => {
    // Do not leave the download waiting if progress events are blocked by a proxy.
    submitDownload();
  };
  progressEvents.onmessage = (event) => {
    let progress;
    try { progress = JSON.parse(event.data); } catch { return; }
    if (progress.state === 'connected') return;
    if (progress.state === 'preparing') {
      progressLabel.textContent = progress.message || 'Getting the video ready…';
      return;
    }
    if (progress.state === 'downloading') {
      const percent = Math.max(0, Math.min(100, Number(progress.percent) || 0));
      progressLabel.textContent = 'Downloading video…';
      progressPercent.textContent = `${Math.round(percent)}%`;
      progressFill.classList.remove('indeterminate');
      progressFill.style.width = `${percent}%`;
      progressTrack.setAttribute('aria-valuenow', String(Math.round(percent)));
      const details = [progress.speed, progress.eta && `about ${progress.eta} left`].filter(Boolean);
      progressDetail.textContent = details.join(' · ');
      return;
    }
    if (progress.state === 'complete') {
      progressLabel.textContent = 'Download complete';
      progressPercent.textContent = '100%';
      progressFill.classList.remove('indeterminate');
      progressFill.style.width = '100%';
      progressTrack.setAttribute('aria-valuenow', '100');
      progressDetail.textContent = 'Check your browser downloads.';
      finishProgress();
      return;
    }
    if (progress.state === 'error') showDownloadError(progress.message);
  };
});

window.addEventListener('message', (event) => {
  if (event.origin !== window.location.origin || event.source !== frame.contentWindow) return;
  if (event.data?.type === 'reelgrab-download-error') showDownloadError(event.data.message);
});

function setMessage(text, success = false) {
  message.textContent = text;
  message.classList.toggle('success', success);
}

function updateClearButton() {
  clearButton.hidden = !input.value;
}

function showDownloadError(text) {
  setMessage(text);
  progressLabel.textContent = 'Download couldn’t start';
  progressDetail.textContent = '';
  progressPercent.textContent = '';
  progressFill.classList.remove('indeterminate');
  progressFill.style.width = '0';
  progressTrack.removeAttribute('aria-valuenow');
  finishProgress();
}

function resetProgress() {
  progressFill.classList.remove('indeterminate');
  progressFill.style.width = '0';
  progressTrack.removeAttribute('aria-valuenow');
  void progressFill.offsetWidth;
  progressFill.style.removeProperty('width');
  progressFill.classList.add('indeterminate');
}

function finishProgress() {
  if (progressEvents) progressEvents.close();
  progressEvents = null;
  submitButton.disabled = false;
  submitButton.innerHTML = 'Download video <span aria-hidden="true">↓</span>';
}
