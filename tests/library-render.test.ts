// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { GET } from '@/app/academia/library/render/route';
import { encodeString } from '@/misc/encode';

const GVIEW_UA = 'Google AppsViewer; drive.google.com';

function requestFor(id?: string, userAgent: string | null = GVIEW_UA): Request {
  const url =
    id === undefined
      ? 'https://classpro.test/academia/library/render'
      : `https://classpro.test/academia/library/render?id=${encodeURIComponent(id)}`;
  return new Request(
    url,
    userAgent === null ? undefined : { headers: { 'user-agent': userAgent } }
  );
}

function requestForTarget(target: string): Request {
  return requestFor(encodeString(target));
}

/**
 * Global invariant for every adversarial input: the handler never throws,
 * never returns 5xx, and any redirect goes to https on exactly
 * raw.githubusercontent.com with a single header-safe Location value.
 */
function expectSafeResponse(response: Response) {
  expect([404, 302]).toContain(response.status);
  if (response.status !== 302) return;
  const location = response.headers.get('location');
  expect(location).not.toBeNull();
  expect(location).not.toMatch(/[\r\n]/);
  const url = new URL(location as string);
  expect(url.protocol).toBe('https:');
  expect(url.hostname).toBe('raw.githubusercontent.com');
}

async function expect404ForTarget(target: string) {
  const response = await GET(requestForTarget(target));
  expect(response.status).toBe(404);
  expect(response.headers.get('location')).not.toBe(target);
}

describe('GET /academia/library/render', () => {
  it('rejects an evil https token with 404, not a redirect (GHSA-r7hx-3p96-p2h8)', async () => {
    const token = encodeString('https://evil.example/login');
    const response = await GET(requestFor(token));

    expect(response.status).toBe(404);
    expect(response.headers.get('location')).not.toBe(
      'https://evil.example/login'
    );
  });

  it('rejects javascript: and data: tokens with 404', async () => {
    for (const target of [
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
    ]) {
      const response = await GET(requestFor(encodeString(target)));

      expect(response.status).toBe(404);
      expect(response.headers.get('location')).not.toBe(target);
    }
  });

  it('returns 404 (no throw) for missing or empty id', async () => {
    await expect(GET(requestFor())).resolves.toMatchObject({ status: 404 });
    await expect(GET(requestFor(''))).resolves.toMatchObject({ status: 404 });
  });

  it('redirects a legitimate raw.githubusercontent.com https token', async () => {
    const target =
      'https://raw.githubusercontent.com/footcricket05/SRMEduHub/main/notes.pdf';
    const response = await GET(requestFor(encodeString(target)));

    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe(target);
  });

  it('rejects a legitimate token without the gview UA (gate precedes redirect)', async () => {
    const target =
      'https://raw.githubusercontent.com/footcricket05/SRMEduHub/main/notes.pdf';
    const token = encodeString(target);
    // No UA, a browser UA, and each gate substring on its own must all
    // hit the UA gate ('NUH UH' 404) even though the token is legitimate
    // and would otherwise 302.
    for (const ua of [
      null,
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120 Safari/537.36',
      'Google AppsViewer;',
      'drive.google.com',
    ]) {
      const response = await GET(requestFor(token, ua));
      expect(response.status).toBe(404);
      expect(response.headers.get('location')).not.toBe(target);
      await expect(response.text()).resolves.toBe('NUH UH');
    }
    // Control: the same token with the full gview UA passes the gate.
    const control = await GET(requestFor(token));
    expect(control.status).toBe(302);
    expect(control.headers.get('location')).toBe(target);
  });

  it('rejects an http://raw.githubusercontent.com token with 404', async () => {
    const target = 'http://raw.githubusercontent.com/some/repo/file.pdf';
    const response = await GET(requestFor(encodeString(target)));

    expect(response.status).toBe(404);
    expect(response.headers.get('location')).not.toBe(target);
  });
});

describe('library render adversarial corpus', () => {
  it('rejects host-confusion targets', async () => {
    for (const target of [
      'https://raw.githubusercontent.com@evil.example/login',
      'https://evil.example@raw.githubusercontent.com@evil.example/',
      'https://raw.githubusercontent.com.evil.example/login',
      'https://evilraw.githubusercontent.com/',
      'https://raw.githubusercontent.com./',
      'https://raw.githubusercontent.com%2e.evil.example/',
      'https://raw.githubusercontent.com%09@evil.example/',
      'https://raw.githubusercontent.com%2f@evil.example/',
      'https://raw.githubusercontent.com%5c@evil.example/',
      'https://raw.githubusercontent.com\u0000.evil.example/',
      'https://sub.raw.githubusercontent.com/',
      'https://evil.example/@raw.githubusercontent.com/',
    ]) {
      await expect404ForTarget(target);
    }
  });

  it('rejects scheme tricks', async () => {
    for (const target of [
      'http://raw.githubusercontent.com/x',
      '//evil.example/x',
      'javascript:alert(1)',
      'data:text/html,<script>1</script>',
      'JaVaScRiPt:alert(1)',
      'https:evil.example',
      'https:\\\\evil.example\\login',
      'https:\\\\raw.githubusercontent.com@evil.example/',
      'https:/\\/evil.example/login',
      'java\tscript:alert(1)',
      'java\nscript:alert(1)',
      'jav\u0000ascript:alert(1)',
    ]) {
      await expect404ForTarget(target);
    }
  });

  it('rejects whitespace/control-padded evil targets', async () => {
    for (const target of [
      ' https://evil.example/login',
      '\thttps://evil.example/login',
      'https://raw.githubu\nsercontent.com@evil.example/',
      'https://evil.example/login\r\nLocation: https://raw.githubusercontent.com/',
    ]) {
      await expect404ForTarget(target);
    }
  });

  it('never injects headers via CRLF in a legit-host target', async () => {
    // WHATWG parsing strips CR/LF and the handler redirects to the
    // re-serialized URL, so this is either a safe raw-host 302 or 404.
    const response = await GET(
      requestForTarget(
        'https://raw.githubusercontent.com/x\r\nLocation: https://evil.example'
      )
    );
    expectSafeResponse(response);
    expect(response.headers.get('location')).not.toMatch(/[\r\n]/);
  });

  it('only ever redirects to the raw host for backslash/fragment/query tricks', async () => {
    for (const target of [
      'https://raw.githubusercontent.com\\@evil.example/',
      'https://raw.githubusercontent.com\\ @evil.example/',
      'https://raw.githubusercontent.com/x#@evil.example/',
      'https://raw.githubusercontent.com/x?u=https://evil.example/',
      ' https://raw.githubusercontent.com/x.pdf',
      'https://evil.example\u0000@raw.githubusercontent.com/',
      'https://raw.githubusercontent.com:443/x',
    ]) {
      const response = await GET(requestForTarget(target));
      expectSafeResponse(response);
    }
  });

  it('rejects malformed tokens cleanly (never throws)', async () => {
    for (const id of [
      undefined,
      '',
      '00000000000',
      '!!!not-base62$$$%%%',
      'éééé',
      encodeString('hello'),
      encodeString('/admin'),
    ]) {
      const response = await GET(requestFor(id));
      expect(response.status).toBe(404);
    }
  });

  it('caps oversized tokens before decode (length DoS guard)', async () => {
    // Longest legitimate stored token is 421 chars; cap is 4096.
    // Timing choice: a generous 10s bound instead of dropping the
    // wall-clock assert entirely. The capped path is an O(1) length
    // check, so 10s cannot flake on a loaded runner short of a >10s
    // stall, while still acting as a hang detector if the cap regresses
    // (uncapped, decode cost grows quadratically with token length).
    const startedAt = Date.now();
    const response = await GET(requestFor('A'.repeat(100_000)));
    expect(response.status).toBe(404);
    expect(Date.now() - startedAt).toBeLessThan(10_000);

    const capped = await GET(requestFor('A'.repeat(4097)));
    expect(capped.status).toBe(404);
  });

  it('passes a token of length exactly 4096 (cap boundary)', async () => {
    // Pad the path until encodeString output is exactly at the cap:
    // 3010 x's (+ '.pdf') after the host prefix yields a 4096-char
    // token (verified against the deterministic codec). It must pass
    // the cap (`id.length > 4096` rejects) and redirect.
    const target = `https://raw.githubusercontent.com/${'x'.repeat(3010)}.pdf`;
    const token = encodeString(target);
    expect(token.length).toBe(4096);

    const response = await GET(requestFor(token));
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe(target);
  });

  it('locks in url.host port semantics (:8443 rejected, :443 normalized)', async () => {
    // route.ts checks url.host, not url.hostname: a non-default port
    // makes host 'raw.githubusercontent.com:8443' -> 404 fail-closed.
    await expect404ForTarget(
      'https://raw.githubusercontent.com:8443/some/repo/file.pdf'
    );
    // The default https port is normalized away by WHATWG URL parsing,
    // so host is exactly 'raw.githubusercontent.com' -> safe 302 with
    // the port dropped in serialization.
    const response = await GET(
      requestForTarget('https://raw.githubusercontent.com:443/x')
    );
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe(
      'https://raw.githubusercontent.com/x'
    );
  });

  it('still redirects a long-but-legitimate token under the cap', async () => {
    const target = `https://raw.githubusercontent.com/a/b/${'x'.repeat(800)}.pdf`;
    const response = await GET(requestForTarget(target));
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe(target);
  });
});

describe('library render deterministic fuzz', () => {
  it('holds the invariant over mutated legit tokens and random strings', async () => {
    // mulberry32, fixed seed: deterministic across runs.
    let state = 0x2f6e2b1d;
    const random = () => {
      state = (state + 0x6d2b79f5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const pick = <T>(items: readonly T[]) =>
      items[Math.floor(random() * items.length)];

    const alphabet =
      '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
    const legitToken = encodeString(
      'https://raw.githubusercontent.com/footcricket05/SRMEduHub/main/notes.pdf'
    );
    const urlPieces = [
      'https://',
      'http://',
      '//',
      'https:',
      'javascript:',
      'data:',
      'raw.githubusercontent.com',
      'evil.example',
      '@',
      '\\',
      '/',
      '.',
      '#',
      '?',
      ':443',
      ' ',
      '\t',
      '\n',
      '\r\nLocation: https://evil.example',
      '%2e',
      '%09',
      'x.pdf',
    ];

    const violations: string[] = [];
    const iterations = 500;
    for (let i = 0; i < iterations; i++) {
      const strategy = Math.floor(random() * 3);
      let id: string;
      if (strategy === 0) {
        // Mutate the legitimate token.
        const chars = [...legitToken];
        const mutations = 1 + Math.floor(random() * 5);
        for (let m = 0; m < mutations; m++) {
          const pos = Math.floor(random() * chars.length);
          const action = random();
          if (action < 0.6) chars[pos] = pick(alphabet.split(''));
          else if (action < 0.8) chars.splice(pos, 0, pick(alphabet.split('')));
          else chars.splice(pos, 1);
        }
        id = chars.join('');
      } else if (strategy === 1) {
        // Random raw id string (printable + control chars).
        const pool = alphabet + '!$%^&*()_+-=[]{};:,.<>?/\\|`~ \t\n\r\u0000é';
        const length = Math.floor(random() * 80);
        id = Array.from({ length }, () => pick(pool.split(''))).join('');
      } else {
        // Random URL-ish target, app-encoded like a real token.
        const pieces = Array.from(
          { length: 1 + Math.floor(random() * 6) },
          () => pick(urlPieces)
        ).join('');
        id = encodeString(pieces);
      }

      try {
        const response = await GET(requestFor(id));
        try {
          expectSafeResponse(response);
        } catch (error) {
          violations.push(
            `iter=${i} strategy=${strategy} id=${JSON.stringify(id)} status=${response.status} location=${JSON.stringify(response.headers.get('location'))}: ${String(error)}`
          );
        }
      } catch (error) {
        violations.push(
          `iter=${i} strategy=${strategy} id=${JSON.stringify(id)} threw: ${String(error)}`
        );
      }
    }

    expect(violations).toEqual([]);
  });
});
