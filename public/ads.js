const slot = document.querySelector('#site-banner');
if (slot) {
  const params = new URLSearchParams(location.search);
  const previewId = params.get('ad-preview-id');
  const previewToken = params.get('ad-preview-token');
  const previewMode = Boolean(previewId || previewToken);
  const endpoint = previewMode
    ? `/api/ads/preview?id=${encodeURIComponent(previewId || '')}&token=${encodeURIComponent(previewToken || '')}`
    : '/api/ads/current';

  const loadAd = () => fetch(endpoint)
    .then((response) => {
      if (!response.ok) throw new Error('Ad request failed.');
      return response.json();
    })
    .then(({ ad, preview }) => {
      if (!ad) return;
      const link = document.createElement(preview ? 'div' : 'a');
      link.className = preview ? 'site-banner-image site-banner-preview-image' : 'site-banner-image';
      if (!preview) {
        link.href = ad.clickUrl;
        link.target = '_blank';
        link.rel = 'sponsored nofollow noopener';
        link.setAttribute('aria-label', 'Sponsored advertisement');
      }
      const image = document.createElement('img');
      image.src = ad.imageUrl;
      image.alt = preview ? 'Advertisement preview; this ad is not live' : 'Sponsored advertisement';
      if (preview) {
        slot.classList.add('site-banner-preview');
        slot.querySelector('.site-banner-label').textContent = 'PREVIEW · NOT LIVE';
      } else {
        image.addEventListener('load', () => {
          fetch(`/ads/${encodeURIComponent(ad.id)}/impression`, { method: 'POST', keepalive: true }).catch(() => {});
        }, { once: true });
      }
      link.append(image);
      slot.querySelector('.site-banner-placeholder, .ad-placeholder')?.remove();
      slot.append(link);
    })
    .catch((error) => {
      if (!previewMode) {
        console.error('Could not load current homepage ad:', error);
        return;
      }
      slot.classList.add('site-banner-preview-error');
      const placeholder = slot.querySelector('.site-banner-placeholder');
      if (placeholder) placeholder.textContent = 'Preview unavailable';
    });

  if (previewMode) {
    slot.hidden = false;
    loadAd();
  } else {
    fetch('/api/config')
      .then((response) => {
        if (!response.ok) throw new Error('Ad configuration request failed.');
        return response.json();
      })
      .then((config) => {
        if (!config.mainPageAdsEnabled) return;
        slot.hidden = false;
        return loadAd();
      })
      .catch((error) => console.error('Could not load homepage ads:', error));
  }
}
