import Gio from '@girs/gio-2.0';
import GLib from '@girs/glib-2.0';
import type { ExtensionBase } from '@girs/gnome-shell/dist/extensions/sharedInternals';
import Soup from '@girs/soup-3.0';
import { getCachePath, logger } from '@pano/utils/shell';
import * as htmlparser2 from 'htmlparser2';

const DEFAULT_USER_AGENT = 'PanoReloaded/1.0 (GNOME Shell Extension)';
const MAX_HTML_BYTES = 1024 * 1024;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const STREAM_CHUNK_SIZE = 64 * 1024;

let session: Soup.Session | null = null;

function getSession(): Soup.Session {
  if (!session) {
    session = new Soup.Session();
    session.timeout = 5;
  }
  return session;
}

export function abortLinkSession(): void {
  if (session) {
    session.abort();
    session = null;
  }
}

const decoder = new TextDecoder();

const debug = logger('link-parser');

export type DocumentMetadata = {
  title: string;
  description: string | undefined;
  imageUrl: string | undefined;
};

function isPrivateOrLoopbackIpV4(host: string): boolean {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!match) {
    return false;
  }
  const a = Number(match[1]);
  const b = Number(match[2]);
  const c = Number(match[3]);
  const d = Number(match[4]);
  if ([a, b, c, d].some((octet) => octet < 0 || octet > 255)) {
    return true;
  }
  if (a === 0 || a === 10 || a === 127) {
    return true;
  }
  if (a === 169 && b === 254) {
    return true;
  }
  if (a === 172 && b >= 16 && b <= 31) {
    return true;
  }
  if (a === 192 && b === 168) {
    return true;
  }
  if (a === 100 && b >= 64 && b <= 127) {
    return true;
  }
  return false;
}

function isPrivateOrLoopbackHost(rawHost: string): boolean {
  const host = rawHost.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) {
    return true;
  }
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) {
    return true;
  }
  if (isPrivateOrLoopbackIpV4(host)) {
    return true;
  }
  if (host === '::1' || host === '::' || host.startsWith('::ffff:')) {
    const mapped = host.startsWith('::ffff:') ? host.slice(7) : '';
    if (!mapped || isPrivateOrLoopbackIpV4(mapped)) {
      return true;
    }
  }
  if (host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:') || host.startsWith('fe80%')) {
    return true;
  }
  return false;
}

export function isSafePreviewUrl(url: string): boolean {
  try {
    const uri = GLib.uri_parse(url, GLib.UriFlags.NONE);
    const scheme = uri.get_scheme()?.toLowerCase();
    if (scheme !== 'http' && scheme !== 'https') {
      return false;
    }
    const host = uri.get_host();
    if (!host || isPrivateOrLoopbackHost(host)) {
      return false;
    }
    return true;
  } catch (_err) {
    return false;
  }
}

export function parseHtmlMetadata(html: string, baseUrl: string): DocumentMetadata {
  let titleMatch = false;
  let titleTag = '';
  let title: string | undefined;
  let description: string | undefined;
  let imageUrl: string | undefined;

  const p = new htmlparser2.Parser(
    {
      onopentag(name, attribs) {
        if (name === 'meta') {
          if (
            !title &&
            (attribs['property'] === 'og:title' ||
              attribs['property'] === 'twitter:title' ||
              attribs['property'] === 'title' ||
              attribs['name'] === 'og:title' ||
              attribs['name'] === 'twitter:title' ||
              attribs['name'] === 'title')
          ) {
            title = attribs['content'];
          } else if (
            !description &&
            (attribs['property'] === 'og:description' ||
              attribs['property'] === 'twitter:description' ||
              attribs['property'] === 'description' ||
              attribs['name'] === 'og:description' ||
              attribs['name'] === 'twitter:description' ||
              attribs['name'] === 'description')
          ) {
            description = attribs['content'];
          } else if (
            !imageUrl &&
            (attribs['property'] === 'og:image' ||
              attribs['property'] === 'twitter:image' ||
              attribs['property'] === 'image' ||
              attribs['name'] === 'og:image' ||
              attribs['name'] === 'twitter:image' ||
              attribs['name'] === 'image')
          ) {
            imageUrl = attribs['content'];
            if (imageUrl && imageUrl.startsWith('/')) {
              try {
                const uri = GLib.uri_parse(baseUrl, GLib.UriFlags.NONE);
                imageUrl = `${uri.get_scheme()}://${uri.get_host()}${imageUrl}`;
              } catch (_err) {
                imageUrl = undefined;
              }
            }
          }
        }
        if (name === 'title') {
          titleMatch = true;
        }
      },
      ontext(chunk) {
        if (titleMatch && !title) {
          titleTag += chunk;
        }
      },
      onclosetag(name) {
        if (name === 'title') {
          titleMatch = false;
        }
      },
    },
    {
      decodeEntities: true,
      lowerCaseTags: true,
      lowerCaseAttributeNames: true,
    },
  );
  p.write(html);
  p.end();

  return {
    title: title || titleTag,
    description,
    imageUrl,
  };
}

function sendSoupMessage(activeSession: Soup.Session, message: Soup.Message): Promise<Gio.InputStream | null> {
  return new Promise((resolve, reject) => {
    activeSession.send_async(message, GLib.PRIORITY_DEFAULT, null, (_sess, res) => {
      try {
        resolve(activeSession.send_finish(res));
      } catch (err) {
        reject(err);
      }
    });
  });
}

function readBytesChunk(stream: Gio.InputStream, size: number): Promise<GLib.Bytes | null> {
  return new Promise((resolve, reject) => {
    stream.read_bytes_async(size, GLib.PRIORITY_DEFAULT, null, (_stream, res) => {
      try {
        resolve(stream.read_bytes_finish(res));
      } catch (err) {
        reject(err);
      }
    });
  });
}

async function readStreamWithLimit(stream: Gio.InputStream, maxBytes: number): Promise<Uint8Array | null> {
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const bytes = await readBytesChunk(stream, STREAM_CHUNK_SIZE);
      if (!bytes) {
        break;
      }
      const data = bytes.get_data();
      if (!data || data.length === 0) {
        break;
      }
      total += data.length;
      if (total > maxBytes) {
        debug(`response exceeded max limit of ${maxBytes} bytes`);
        return null;
      }
      chunks.push(data);
    }
  } finally {
    try {
      stream.close(null);
    } catch (_err) {
      // Ignore close errors
    }
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return merged;
}

export const getDocument = async (url: string): Promise<DocumentMetadata> => {
  const defaultResult: DocumentMetadata = {
    title: '',
    description: '',
    imageUrl: '',
  };

  if (!isSafePreviewUrl(url)) {
    debug(`skipping unsafe or local preview url: ${url}`);
    return defaultResult;
  }

  try {
    const message = Soup.Message.new('GET', url);
    message.requestHeaders.append('User-Agent', DEFAULT_USER_AGENT);
    const stream = await sendSoupMessage(getSession(), message);

    if (!stream) {
      debug(`no response stream from ${url}`);
      return defaultResult;
    }

    if (message.statusCode < 200 || message.statusCode >= 300) {
      stream.close(null);
      debug(`unexpected status ${message.statusCode} from ${url}`);
      return defaultResult;
    }

    const [contentType] = message.responseHeaders.get_content_type();
    if (contentType && !contentType.startsWith('text/html') && !contentType.startsWith('application/xhtml+xml')) {
      stream.close(null);
      debug(`skipping non-HTML content type ${contentType} from ${url}`);
      return defaultResult;
    }

    const bytes = await readStreamWithLimit(stream, MAX_HTML_BYTES);
    if (!bytes) {
      return defaultResult;
    }

    return parseHtmlMetadata(decoder.decode(bytes), url);
  } catch (err) {
    debug(`failed to parse link ${url}. err: ${err}`);
  }

  return defaultResult;
};

export const getImage = async (
  ext: ExtensionBase,
  imageUrl: string | undefined,
): Promise<[string | null, Gio.File | null]> => {
  if (imageUrl && isSafePreviewUrl(imageUrl)) {
    try {
      const checksum = GLib.compute_checksum_for_string(GLib.ChecksumType.MD5, imageUrl, imageUrl.length);
      const cachedImage = Gio.File.new_for_path(`${getCachePath(ext)}/${checksum}.png`);

      if (cachedImage.query_exists(null)) {
        return [checksum, cachedImage];
      }

      const message = Soup.Message.new('GET', imageUrl);
      message.requestHeaders.append('User-Agent', DEFAULT_USER_AGENT);
      const stream = await sendSoupMessage(getSession(), message);
      if (!stream) {
        debug('no response while fetching the image');
        return [null, null];
      }

      if (message.statusCode < 200 || message.statusCode >= 300) {
        stream.close(null);
        debug(`unexpected image status ${message.statusCode} from ${imageUrl}`);
        return [null, null];
      }

      const [contentType] = message.responseHeaders.get_content_type();
      if (contentType && !contentType.startsWith('image/')) {
        stream.close(null);
        debug(`skipping non-image content type ${contentType} from ${imageUrl}`);
        return [null, null];
      }

      const data = await readStreamWithLimit(stream, MAX_IMAGE_BYTES);
      if (!data || data.length === 0) {
        debug('empty or oversized response while fetching the image');
        return [null, null];
      }

      cachedImage.replace_contents(data, null, false, Gio.FileCreateFlags.REPLACE_DESTINATION, null);

      return [checksum, cachedImage];
    } catch (err) {
      debug(`failed to load image: ${imageUrl}. err: ${err}`);
    }
  }

  return [null, null];
};
