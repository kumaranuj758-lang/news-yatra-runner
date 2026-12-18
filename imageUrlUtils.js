const BLOGGER_BASE_URL = 'https://newsyatraofficial.blogspot.com/';
const IMAGE_ATTRIBUTES = ['src', 'data-src', 'data-original', 'data-lazy-src'];

function decodeHtmlAttribute(value) {
  return String(value ?? '')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, code) => {
      const point = Number(code);
      return point <= 0x10ffff ? String.fromCodePoint(point) : '';
    })
    .replace(/&#x([\da-f]+);/gi, (_, code) => {
      const point = parseInt(code, 16);
      return point <= 0x10ffff ? String.fromCodePoint(point) : '';
    });
}

export function normalizeImageUrl(value, baseUrl = BLOGGER_BASE_URL) {
  const raw = decodeHtmlAttribute(value).trim();
  if (!raw || /^(?:null|undefined)$/i.test(raw) || /[\u0000-\u001f]/.test(raw)) return null;

  if (/^data:/i.test(raw)) {
    return /^data:image\/(?:jpe?g|png|webp);base64,[a-z\d+/=\s]+$/i.test(raw) && raw.includes(',')
      ? raw.replace(/\s/g, '')
      : null;
  }
  if (/%(?![\da-f]{2})/i.test(raw)) return null;

  const base = /^https?:\/\//i.test(String(baseUrl)) ? baseUrl : BLOGGER_BASE_URL;
  try {
    const resolved = new URL(raw, base);
    if (!['http:', 'https:'].includes(resolved.protocol) || resolved.username || resolved.password) return null;
    return resolved.href;
  } catch {
    return null;
  }
}

export function extractImageElements(html = '') {
  const tags = String(html).match(/<img\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi) || [];
  return tags.map((tag) => {
    const attributes = Object.create(null);
    const attributePattern = /([^\s=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
    let match;
    while ((match = attributePattern.exec(tag))) {
      const name = match[1].toLowerCase();
      if (name === 'img') continue;
      if (!attributes[name]) {
        attributes[name] = {
          present: true,
          value: match[2] ?? match[3] ?? match[4] ?? ''
        };
      }
    }
    return attributes;
  });
}

function srcsetValues(value) {
  return String(value || '').split(',').map((entry) => entry.trim().split(/\s+/)[0]).filter(Boolean);
}

export function extractImageSourceCandidates(html = '', baseUrl = BLOGGER_BASE_URL) {
  const candidates = [];
  for (const attributes of extractImageElements(html)) {
    for (const name of IMAGE_ATTRIBUTES) {
      const attribute = attributes[name];
      if (attribute?.present) candidates.push(attribute.value);
    }
    if (attributes.srcset?.present) candidates.push(...srcsetValues(attributes.srcset.value));
  }
  return Array.from(new Set(candidates.map((candidate) => normalizeImageUrl(candidate, baseUrl)).filter(Boolean)));
}
