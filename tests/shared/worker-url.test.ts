import { describe, expect, it } from 'bun:test';
import { formatHostForUrl, InvalidWorkerUrlError, isLoopbackHostname, normalizeWorkerBaseUrl } from '../../src/shared/worker-url';

describe('formatHostForUrl', () => {
  it('brackets a bare IPv6 address', () => {
    expect(formatHostForUrl('::1')).toBe('[::1]');
  });

  it('keeps an already bracketed IPv6 address as is', () => {
    expect(formatHostForUrl('[::1]')).toBe('[::1]');
  });

  for (const host of ['127.0.0.1', 'host.docker.internal', '0.0.0.0']) {
    it(`returns ${host} unchanged`, () => {
      expect(formatHostForUrl(host)).toBe(host);
    });
  }
});

describe('normalizeWorkerBaseUrl', () => {
  it('accepts HTTPS worker URLs and preserves a reverse-proxy path', () => {
    expect(normalizeWorkerBaseUrl(' https://worker.example/mem/ ')).toBe('https://worker.example/mem');
  });

  it('allows loopback HTTP URLs for local workers and port forwards', () => {
    expect(normalizeWorkerBaseUrl('http://127.0.0.1:37777')).toBe('http://127.0.0.1:37777');
    expect(normalizeWorkerBaseUrl('http://[::1]:37777/')).toBe('http://[::1]:37777');
  });

  it('rejects invalid URLs instead of falling back to the host and port', () => {
    expect(() => normalizeWorkerBaseUrl('worker.example:37777')).toThrow('use http or https');
    expect(() => normalizeWorkerBaseUrl('http://[broken')).toThrow('absolute http(s) URL');
    expect(() => normalizeWorkerBaseUrl('file:///tmp/worker')).toThrow('use http or https');
  });

  it('throws a named error, so callers can tell it from an unreachable worker', () => {
    expect(() => normalizeWorkerBaseUrl('http://worker.example')).toThrow(InvalidWorkerUrlError);
    expect(() => normalizeWorkerBaseUrl('not a url')).toThrow(InvalidWorkerUrlError);
  });

  it('requires HTTPS for a non-loopback worker', () => {
    expect(() => normalizeWorkerBaseUrl('http://worker.example:37777')).toThrow('https for non-loopback');
  });

  it('rejects URL credentials and request modifiers', () => {
    expect(() => normalizeWorkerBaseUrl('https://user:secret@worker.example')).toThrow('cannot include credentials');
    expect(() => normalizeWorkerBaseUrl('https://worker.example?token=secret')).toThrow('cannot include credentials');
  });
});


describe('worker base URL delimiters', () => {
  for (const suffix of ['?', '#', '?#', '/mem/?', '/mem/#']) {
    it(`rejects an empty request modifier in ${suffix}`, () => {
      expect(() => normalizeWorkerBaseUrl(`https://worker.example${suffix}`))
        .toThrow(InvalidWorkerUrlError);
    });
  }

  it('preserves encoded question marks and hashes in a proxy path', () => {
    expect(normalizeWorkerBaseUrl('https://worker.example/mem%3F%23/'))
      .toBe('https://worker.example/mem%3F%23');
  });
});

describe('isLoopbackHostname', () => {
  it('accepts valid loopback hostnames and IPv4/IPv6 loopback literals', () => {
    for (const host of [
      'localhost',
      'localhost.',
      'app.localhost',
      'a.b.localhost.',
      '127.0.0.1',
      '127.255.255.254',
      '::1',
      '[::1]',
      '0:0:0:0:0:0:0:1',
      '[::ffff:127.0.0.1]',
      '[::ffff:7f00:1]',
      '::ffff:127.0.0.1',
    ]) {
      expect(isLoopbackHostname(host)).toBe(true);
    }
    expect(normalizeWorkerBaseUrl('http://localhost.:37777')).toBe('http://localhost.:37777');
    expect(normalizeWorkerBaseUrl('http://[::ffff:127.0.0.1]:37777')).toBe('http://[::ffff:7f00:1]:37777');
  });

  it('rejects out-of-range IPv4 octets, unmatched brackets, empty labels, and non-IPv6 bracketed hosts', () => {
    for (const host of [
      '',
      '.localhost',
      'a..localhost',
      '-bad.localhost',
      '127.999.0.1',
      '127.0.0.256',
      '127.01.0.1',
      '127.1',
      '[localhost',
      'localhost]',
      '[localhost]',
      '[127.0.0.1]',
      '[::1',
      '::1]',
      '[::ffff:192.168.1.1]',
      '[::ffff:c0a8:101]',
      '::2',
    ]) {
      expect(isLoopbackHostname(host)).toBe(false);
    }
  });
});

