function formatNetscapeCookies(cookies) {
  const lines = cookies.map((cookie) => {
    const domain = cookie.httpOnly ? `#HttpOnly_${cookie.domain}` : cookie.domain;
    const includeSubdomains = cookie.domain.startsWith('.') ? 'TRUE' : 'FALSE';
    const expires = cookie.expires > 0 ? Math.floor(cookie.expires) : 0;
    return [domain, includeSubdomains, cookie.path, cookie.secure ? 'TRUE' : 'FALSE', expires, cookie.name, cookie.value].join('\t');
  });
  return `# Netscape HTTP Cookie File\n${lines.join('\n')}\n`;
}

function hasInstagramSessionCookie(contents) {
  return contents.split(/\r?\n/).some((line) => {
    if (!line || (line.startsWith('#') && !line.startsWith('#HttpOnly_'))) return false;
    const fields = line.split('\t');
    if (fields.length < 7 || fields[5] !== 'sessionid') return false;
    const domain = fields[0].replace(/^#HttpOnly_/, '').replace(/^\./, '').toLowerCase();
    return ['instagram.com', 'www.instagram.com', 'm.instagram.com'].includes(domain);
  });
}

module.exports = { formatNetscapeCookies, hasInstagramSessionCookie };
