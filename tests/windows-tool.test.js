import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Windows PowerShell 5.1 reads a script without a BOM in the local code page (accents broken), and
// cmd.exe wants CRLF line ends: keep the "send to Edge" tool in the form Windows expects.
test('the Windows tool keeps its BOM and CRLF line ends', () => {
  const ps1 = readFileSync(new URL('../garmin/outils/vers-edge.ps1', import.meta.url));
  assert.deepEqual([...ps1.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'vers-edge.ps1 must start with a UTF-8 BOM');
  for (const [name, buf] of [['vers-edge.ps1', ps1], ['RandoPacer-vers-Edge.cmd', readFileSync(new URL('../RandoPacer-vers-Edge.cmd', import.meta.url))]]) {
    const text = buf.toString('utf8');
    assert.equal((text.match(/\r\n/g) || []).length, (text.match(/\n/g) || []).length, `${name} must use CRLF line ends`);
  }
  const cmd = readFileSync(new URL('../RandoPacer-vers-Edge.cmd', import.meta.url), 'latin1');
  assert.match(cmd, /^[\x00-\x7f]*$/, 'RandoPacer-vers-Edge.cmd must stay plain ASCII');
  assert.match(cmd, /garmin\\outils\\vers-edge\.ps1/);
});
