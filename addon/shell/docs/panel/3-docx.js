/**
 * Looks inside the Word file Google made, before it is saved: every reviewed paragraph must be there,
 * and anything extra Google added (author, links, comments) is returned so it can be checked.
 * No page code.
 */
var PmuDocx = (function () {
  'use strict';

  function bytesOf(base64) {
    var s = atob(base64), out = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }

  /** The files in a .zip, as { name: text }, only those whose names pass `want`. */
  async function unzip(bytes, want) {
    var v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), end = bytes.length - 22;
    while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
    if (end < 0) throw new Error('Not a zip file.');
    var count = v.getUint16(end + 10, true), at = v.getUint32(end + 16, true), out = {}, utf8 = new TextDecoder();
    for (var i = 0; i < count; i++) {
      if (v.getUint32(at, true) !== 0x02014b50) throw new Error('Damaged zip file.');
      var method = v.getUint16(at + 10, true), size = v.getUint32(at + 20, true), nameLength = v.getUint16(at + 28, true), local = v.getUint32(at + 42, true);
      var name = utf8.decode(bytes.subarray(at + 46, at + 46 + nameLength));
      if (want(name)) {
        var from = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true), data = bytes.slice(from, from + size);
        if (method === 8) data = new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
        else if (method !== 0) throw new Error('Unknown zip method.');
        out[name] = utf8.decode(data);
      }
      at += 46 + nameLength + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
    }
    return out;
  }

  function plain(xml) {
    return xml.replace(/<\/w:p>|<w:(br|tab|cr)\b[^>]*>/g, ' ').replace(/<[^>]*>/g, '').replace(/&(lt|gt|quot|apos|amp|#x?[0-9a-fA-F]+);/g, function (m, e) {
      if (e.charAt(0) === '#') return String.fromCodePoint(e.charAt(1) === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
      return { lt: '<', gt: '>', quot: '"', apos: '\'', amp: '&' }[e];
    });
  }

  /** Letters and digits only, because Word writes spaces, tabs and some hyphens in its own way. */
  function bare(text) { return text.normalize('NFC').replace(/[^\p{L}\p{N}]+/gu, ''); }

  /**
   * tabs: [{ name, texts }] as reviewed. Returns { missing: [tab name], authors, extras: [{ where, text }] }.
   */
  async function inspect(base64, tabs) {
    var files = await unzip(bytesOf(base64), function (n) { return /\.(xml|rels)$/.test(n); });
    if (!files['word/document.xml']) throw new Error('No document in the Word file.');
    var main = '', extras = [];
    Object.keys(files).forEach(function (n) {
      if (/^word\/(document|header\d*|footer\d*|footnotes)\.xml$/.test(n)) main += '\u0000' + plain(files[n]);
      else if (/^word\/comments\w*\.xml$/.test(n)) {
        extras.push({ where: 'Comments in the Word file', text: plain(files[n]) });
        (files[n].match(/w:(?:author|initials)="[^"]*"/g) || []).forEach(function (a) { extras.push({ where: 'Comment author', text: plain(a.replace(/^.*?="|"$/g, '')) }); });
      } else if (/^docProps\//.test(n)) extras.push({ where: 'Word file details', text: plain(files[n].replace(/></g, '> <')) });
      if (/\.rels$/.test(n)) (files[n].match(/<Relationship\b[^>]*TargetMode="External"[^>]*>/g) || []).forEach(function (r) {
        extras.push({ where: 'Link address', text: plain((/Target="([^"]*)"/.exec(r) || ['', ''])[1]) });
      });
    });
    // Descriptions of pictures are attributes, so plain() does not see them.
    ((files['word/document.xml']).match(/\b(?:descr|title)="[^"]+"/g) || []).forEach(function (a) { extras.push({ where: 'Image description', text: plain(a.replace(/^.*?="|"$/g, '')) }); });
    var all = bare(main);
    var core = files['docProps/core.xml'] || '';
    return {
      missing: tabs.filter(function (t) { return t.texts.some(function (x) { return all.indexOf(bare(x)) === -1; }); }).map(function (t) { return t.name; }),
      authors: (core.match(/<(dc:creator|cp:lastModifiedBy)>[^<]+/g) || []).map(function (a) { return plain(a); }),
      extras: extras.filter(function (x) { return x.text.trim(); })
    };
  }

  return { inspect: inspect, bytesOf: bytesOf };
})();
if (typeof module !== 'undefined') module.exports = PmuDocx;
