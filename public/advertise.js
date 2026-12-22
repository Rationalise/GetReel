const form = document.querySelector('#booking-form');
const status = document.querySelector('#booking-status');
const button = document.querySelector('#checkout-button');
const creativeInput = form.querySelector('[name="creative"]');
const homepagePreview = document.querySelector('#homepage-preview');
const homepagePreviewEmpty = document.querySelector('#homepage-preview-empty');
const homepagePreviewBadge = document.querySelector('#homepage-preview-badge');
const homepagePreviewViewport = document.querySelector('#homepage-preview-viewport');
const homepagePreviewFrame = document.querySelector('#homepage-preview-frame');
const homepagePreviewError = document.querySelector('#homepage-preview-error');
let previewUrl = '';
let homepageMarkupPromise;
let previewRevision = 0;
let previewTheme = getHomepageTheme();
let testMode = false;

document.querySelector('#year').textContent = new Date().getFullYear();
renderHomepagePreview().catch(showPreviewError);
loadBookingConfig();

creativeInput.addEventListener('change', () => {
  const file = creativeInput.files?.[0];
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = '';
  if (!file) {
    resetHomepagePreview();
    return;
  }
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    creativeInput.value = '';
    resetHomepagePreview();
    setStatus('Choose a JPG, PNG, or WebP image.', true);
    return;
  }
  if (file.size > 8 * 1024 * 1024) {
    creativeInput.value = '';
    resetHomepagePreview();
    setStatus('That image is over 8 MB. Choose a smaller image.', true);
    return;
  }
  previewUrl = URL.createObjectURL(file);
  renderHomepagePreview(previewUrl, true).catch((error) => showPreviewError(error, true));
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!form.reportValidity()) return;
  const file = creativeInput.files?.[0];
  if (!file || file.size > 8 * 1024 * 1024 || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    setStatus('Choose a JPG, PNG, or WebP image under 8 MB.', true);
    return;
  }
  button.disabled = true;
  button.textContent = testMode ? 'Saving test upload…' : 'Preparing secure checkout…';
  setStatus(testMode ? 'Uploading your image in admin-only test mode. No payment will be taken.' : 'Uploading your image and creating your booking.');
  try {
    const headers = {};
    if (testMode) {
      const password = window.prompt('Enter the admin password to authorize this no-payment upload test.');
      if (!password) {
        button.disabled = false;
        button.textContent = 'Upload test creative (no payment)';
        setStatus('Test upload cancelled.');
        return;
      }
      headers.Authorization = makeBasicAuthorization('admin', password);
    }
    const response = await fetch('/api/ad-orders', { method: 'POST', headers, body: new FormData(form) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'We couldn’t create the booking.');
    sessionStorage.setItem('reelgrab-ad-status', result.statusUrl);
    if (result.testMode) {
      window.location.assign(result.previewUrl);
      return;
    }
    window.location.assign(result.checkoutUrl);
  } catch (error) {
    setStatus(error.message || 'Something went wrong. Please try again.', true);
    button.disabled = false;
    if (testMode) button.textContent = 'Upload test creative (no payment)';
    else button.innerHTML = 'Continue to secure payment <span aria-hidden="true">↗</span>';
  }
});

async function loadBookingConfig() {
  try {
    const response = await fetch('/api/config');
    const config = await response.json();
    if (config.testBookingsEnabled) {
      testMode = true;
      setStatus('Admin-only test mode is enabled. No payment will be taken.');
      button.disabled = false;
      button.textContent = 'Upload test creative (no payment)';
      return;
    }
    if (!config.checkoutEnabled) {
      setStatus('Stripe test checkout is not configured. Add test API keys, a webhook secret, campaign prices, the public URL, admin password, and persistent booking storage; keep no-payment test mode off.');
      button.disabled = true;
      button.textContent = 'Stripe checkout unavailable';
      return;
    }
    for (const [plan, label] of [['7day', '#price-7day'], ['30day', '#price-30day']]) {
      const option = form.querySelector(`[name="package"][value="${plan}"]`);
      if (config.prices[plan] === null) {
        option.disabled = true;
        option.closest('.campaign-option').classList.add('unavailable');
        document.querySelector(label).textContent = 'Not available yet';
      } else {
        document.querySelector(label).textContent = money(config.prices[plan], config.currency);
      }
    }
    setStatus('The price shown is the full campaign price. Review your booking on the next step before you pay.');
    button.disabled = false;
    button.innerHTML = 'Continue to secure payment <span aria-hidden="true">↗</span>';
  } catch {
    setStatus('Could not load booking options. Please try again later.', true);
  }
}

function makeBasicAuthorization(username, password) {
  const bytes = new TextEncoder().encode(`${username}:${password}`);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `Basic ${btoa(binary)}`;
}

function money(cents, currency) {
  const formatter = new Intl.NumberFormat(undefined, { style: 'currency', currency });
  return formatter.format(cents / (10 ** formatter.resolvedOptions().maximumFractionDigits));
}

function setStatus(text, error = false) {
  status.textContent = text;
  status.classList.toggle('error', error);
}

async function renderHomepagePreview(imageUrl = '', reveal = false) {
  const revision = ++previewRevision;
  const homepageMarkup = await loadHomepageMarkup();
  if (revision !== previewRevision) return;

  const homepage = new DOMParser().parseFromString(homepageMarkup, 'text/html');
  homepage.querySelectorAll('script').forEach((script) => script.remove());
  const banner = homepage.querySelector('#site-banner');
  if (!banner) throw new Error('The homepage banner is unavailable for preview.');
  banner.hidden = false;

  if (imageUrl) {
    banner.classList.add('site-banner-preview');
    banner.querySelector('.site-banner-label').textContent = 'PREVIEW · NOT LIVE';
    banner.querySelector('.site-banner-placeholder')?.remove();
    const image = homepage.createElement('img');
    image.src = imageUrl;
    image.alt = 'Your uploaded creative in the homepage ad placement';
    const imageFrame = homepage.createElement('div');
    imageFrame.className = 'site-banner-image site-banner-preview-image';
    imageFrame.append(image);
    banner.append(imageFrame);
  }

  homepagePreviewEmpty.hidden = true;
  homepagePreviewBadge.textContent = imageUrl ? 'PREVIEW · NOT LIVE' : 'AD PLACEHOLDER';
  homepagePreviewFrame.hidden = false;
  homepagePreviewError.hidden = true;
  homepagePreviewFrame.style.removeProperty('height');
  homepagePreviewViewport.style.removeProperty('height');
  homepagePreviewFrame.addEventListener('load', () => {
    if (revision !== previewRevision) return;
    const previewDocument = homepagePreviewFrame.contentDocument;
    if (!previewDocument) return;
    applyPreviewTheme(previewDocument, previewTheme);
    const themeButton = previewDocument.querySelector('#theme-toggle');
    themeButton?.addEventListener('click', (event) => {
      event.preventDefault();
      previewTheme = previewTheme === 'dark' ? 'light' : 'dark';
      applyPreviewTheme(previewDocument, previewTheme);
    });
    previewDocument.querySelectorAll('form').forEach((previewForm) => {
      previewForm.addEventListener('submit', (event) => event.preventDefault());
    });
    fitHomepagePreview(reveal);
  }, { once: true });
  homepagePreviewFrame.srcdoc = `<!doctype html>\n${homepage.documentElement.outerHTML}`;
}

function resetHomepagePreview() {
  renderHomepagePreview().catch(showPreviewError);
}

function showPreviewError(error, reveal = false) {
  homepagePreviewEmpty.hidden = true;
  homepagePreviewFrame.hidden = true;
  homepagePreviewError.hidden = false;
  homepagePreviewBadge.textContent = 'PREVIEW UNAVAILABLE';
  homepagePreviewError.textContent = error.message || 'Could not generate the homepage preview.';
  if (reveal) revealHomepagePreview();
}

function loadHomepageMarkup() {
  if (!homepageMarkupPromise) {
    homepageMarkupPromise = fetch('/').then((response) => {
      if (!response.ok) throw new Error('Could not load the homepage for preview.');
      return response.text();
    });
  }
  return homepageMarkupPromise;
}

function getHomepageTheme() {
  try {
    const savedTheme = window.localStorage.getItem('getreel-theme');
    if (savedTheme === 'dark' || savedTheme === 'light') return savedTheme;
  } catch (error) {
    console.error('Could not read the saved theme preference:', error);
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function applyPreviewTheme(previewDocument, theme) {
  const isDark = theme === 'dark';
  previewDocument.documentElement.dataset.theme = isDark ? 'dark' : 'light';
  const themeButton = previewDocument.querySelector('#theme-toggle');
  themeButton?.setAttribute('aria-pressed', String(isDark));
  themeButton?.setAttribute('aria-label', `Switch to ${isDark ? 'light' : 'dark'} mode`);
  const themeIcon = previewDocument.querySelector('#theme-icon');
  if (themeIcon) themeIcon.textContent = isDark ? '☀' : '☾';
  const themeLabel = previewDocument.querySelector('#theme-label');
  if (themeLabel) themeLabel.textContent = isDark ? 'Light mode' : 'Dark mode';
  const themeColor = previewDocument.querySelector('meta[name="theme-color"]');
  if (themeColor) themeColor.content = isDark ? '#171627' : '#f7f6f2';
}

function revealHomepagePreview() {
  if (window.matchMedia('(min-width: 761px)').matches) return;
  requestAnimationFrame(() => {
    const top = homepagePreview.getBoundingClientRect().top + window.scrollY;
    window.scrollTo({
      top: Math.max(0, top - 8),
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
    });
  });
}

function fitHomepagePreview(reveal = false) {
  if (homepagePreviewFrame.hidden) return;
  const previewDocument = homepagePreviewFrame.contentDocument;
  if (!previewDocument) return;
  const viewportWidth = homepagePreviewViewport.clientWidth;
  const frameWidth = window.innerWidth > 760 ? 970 : viewportWidth;
  const scale = Math.min(1, viewportWidth / frameWidth);
  homepagePreviewFrame.style.width = `${frameWidth}px`;
  homepagePreviewFrame.style.transform = `scale(${scale})`;
  homepagePreviewFrame.style.transformOrigin = 'top left';
  requestAnimationFrame(() => {
    const fullHeight = Math.max(previewDocument.documentElement.scrollHeight, previewDocument.body.scrollHeight);
    homepagePreviewFrame.style.height = `${fullHeight + 8}px`;
    homepagePreviewViewport.style.height = `${(fullHeight + 8) * scale}px`;
    if (reveal) revealHomepagePreview();
  });
}

window.addEventListener('resize', () => fitHomepagePreview());
window.addEventListener('pagehide', () => {
  if (previewUrl) URL.revokeObjectURL(previewUrl);
});
