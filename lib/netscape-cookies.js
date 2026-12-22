function formatNetscapeCookies(cookies) {
  const lines = cookies.map((cookie) => {
    const domain = cookie.httpOnly ? `#HttpOnly_${cookie.domain}` : cookie.domain;
    const includeSubdomains = cookie.domain.startsWith('.') ? 'TRUE' : 'FALSE';
    const expires = cookie.expires > 0 ? Math.floor(cookie.expires) : 0;
    return [domain, includeSubdomains, cookie.path, cookie.secure ? 'TRUE' : 'FALSE', expires, cookie.name, cookie.value].join('\t');
  });
  return `# Netscape HTTP Cookie File\n${lines.join('\n')}\n`;
}

function getNetscapeCookieEntries(contents) {
  return contents.split(/\r?\n/).flatMap((line) => {
    if (!line || (line.startsWith('#') && !line.startsWith('#HttpOnly_'))) return [];
    const fields = line.split('\t');
    if (fields.length < 7 || !fields[6]) return [];
    const domain = fields[0].replace(/^#HttpOnly_/, '').replace(/^\./, '').toLowerCase();
    return [{ domain, name: fields[5] }];
  });
}

function hasInstagramSessionCookie(contents) {
  return getNetscapeCookieEntries(contents).some(({ domain, name }) =>
    name === 'sessionid' && ['instagram.com', 'www.instagram.com', 'm.instagram.com'].includes(domain)
  );
}

function hasYouTubeCookieEntries(contents) {
  return getNetscapeCookieEntries(contents).some(({ domain }) =>
    domain === 'youtube.com' || domain.endsWith('.youtube.com')
  );
}

module.exports = { formatNetscapeCookies, hasInstagramSessionCookie, hasYouTubeCookieEntries };
