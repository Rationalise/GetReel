const form = document.querySelector('#booking-form');
const status = document.querySelector('#booking-status');
const button = document.querySelector('#checkout-button');
const creativeInput = form.querySelector('[name="creative"]');
const preview = document.querySelector('#creative-preview');
let previewUrl = '';
let testMode = false;

document.querySelector('#year').textContent = new Date().getFullYear();
loadBookingConfig();

creativeInput.addEventListener('change', () => {
  const file = creativeInput.files?.[0];
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = '';
  if (!file) { preview.hidden = true; return; }
  if (file.size > 8 * 1024 * 1024) {
    creativeInput.value = '';
    preview.hidden = true;
    setStatus('That image is over 8 MB. Choose a smaller image.', true);
    return;
  }
  previewUrl = URL.createObjectURL(file);
  document.querySelector('#creative-image').src = previewUrl;
  document.querySelector('#creative-name').textContent = `${file.name} · ${(file.size / 1024 / 1024).toFixed(1)} MB`;
  preview.hidden = false;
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
      setStatus('Online booking is not open yet. Contact us for current rates and availability.');
      button.disabled = true;
      button.textContent = 'Bookings opening soon';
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
