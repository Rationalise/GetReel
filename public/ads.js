const slot = document.querySelector('#ad-slot');
if (slot) {
  fetch('/api/ads/current')
    .then((response) => response.json())
    .then(({ ad }) => {
      if (!ad) return;
      const link = document.createElement('a');
      link.className = 'live-ad';
      link.href = ad.clickUrl;
      link.target = '_blank';
      link.rel = 'sponsored nofollow noopener';
      link.setAttribute('aria-label', 'Sponsored advertisement');
      const image = document.createElement('img');
      image.src = ad.imageUrl;
      image.alt = 'Sponsored advertisement';
      image.addEventListener('load', () => {
        fetch(`/ads/${encodeURIComponent(ad.id)}/impression`, { method: 'POST', keepalive: true }).catch(() => {});
      }, { once: true });
      link.append(image);
      slot.querySelector('.ad-placeholder')?.remove();
      slot.append(link);
    })
    .catch(() => {});
}
