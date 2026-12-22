const slot = document.querySelector('#ad-slot');
if (slot) {
  const params = new URLSearchParams(location.search);
  const previewId = params.get('ad-preview-id');
  const previewToken = params.get('ad-preview-token');
  const previewMode = Boolean(previewId || previewToken);
  const endpoint = previewMode
    ? `/api/ads/preview?id=${encodeURIComponent(previewId || '')}&token=${encodeURIComponent(previewToken || '')}`
    : '/api/ads/current';

  fetch(endpoint)
    .then((response) => {
      if (!response.ok) throw new Error('Ad request failed.');
      return response.json();
    })
    .then(({ ad, preview }) => {
      if (!ad) return;
      const link = document.createElement(preview ? 'div' : 'a');
      link.className = preview ? 'live-ad ad-preview-image' : 'live-ad';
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
        slot.classList.add('ad-preview');
        slot.querySelector('.ad-label').textContent = 'PREVIEW · NOT LIVE';
      } else {
        image.addEventListener('load', () => {
          fetch(`/ads/${encodeURIComponent(ad.id)}/impression`, { method: 'POST', keepalive: true }).catch(() => {});
        }, { once: true });
      }
      link.append(image);
      slot.querySelector('.ad-placeholder')?.remove();
      slot.append(link);
    })
    .catch(() => {
      if (!previewMode) return;
      slot.classList.add('ad-preview-error');
      const placeholder = slot.querySelector('.ad-placeholder');
      if (placeholder) placeholder.textContent = 'Preview unavailable';
    });
}
