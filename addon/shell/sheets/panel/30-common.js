/** Screens the masking, download and restoring workflows share. Data only reaches the page as text. */
var PmuSheetsUi = (function () {
  'use strict';

  // Styles only these screens need.
  document.head.appendChild(document.createElement('style')).textContent =
    'textarea{width:100%;padding:6px 8px;font:inherit;border:1px solid var(--border);border-radius:6px;background:#fff;color:inherit}' +
    '.finding{border-top:1px solid var(--line);padding:8px 0;margin:0}.finding p{margin:4px 0}.label{font-weight:600;margin:10px 0 4px}' +
    '.check input{flex:none}ul{padding-left:20px;margin:6px 0}details>summary{padding:4px 0}';

  function count(n, one, many) { return n + ' ' + (n === 1 ? one : many || one + 's'); }

  /**
   * Makes sure the add-on can read a file, then calls next(about). The open original needs one click in
   * Google's own file window, because only that lets the add-on see people chips and hidden links.
   */
  async function withAccess(ctx, next) {
    var about = await ctx.host('inspectSpreadsheet', {});
    if (about.canRead) return next(about);
    ctx.screen('Let the add-on check this file', [
      ctx.p('To find names behind people chips and links, the add-on needs you to choose this file once in Google\'s file window. Only this file is listed.'),
      ctx.p('This gives the add-on access to this one file, not to the rest of your Drive.', 'muted'),
      ctx.info.pickerReady ? null : ctx.note('error', ['The file window is not set up for this add-on. Ask the person who set it up.']),
      ctx.button('Choose this file', function () { ctx.run('Opening Google\'s file window...', function () { return ctx.host('showThisFilePicker'); }); }, true),
      ctx.button('Continue', function () {
        ctx.run('Checking...', async function () {
          var again = await ctx.host('inspectSpreadsheet', {});
          if (!again.canRead) throw PmuFlow.PmuError('no-access', 'The add-on still cannot read this file. Choose "Choose this file", pick the file, press Select, close that window, then choose Continue.');
          await next(again);
        });
      })
    ]);
  }

  function setBusy(text) { document.getElementById('busy').textContent = text; }

  function check(ctx, text, checked, change) {
    var box = ctx.el('input', { type: 'checkbox' });
    box.checked = !!checked;
    box.addEventListener('change', function () { change(box.checked); });
    return ctx.el('label', { cls: 'check' }, [box, ctx.el('span', { text: text })]);
  }

  function select(ctx, label, options, value, change) {
    var box = ctx.el('select', { 'aria-label': label }, options.map(function (o) { return ctx.el('option', { value: String(o.value), text: o.text }); }));
    box.value = String(value);
    box.addEventListener('change', function () { change(box.value); });
    return box;
  }

  function details(ctx, title, children, open) {
    var d = ctx.el('details', open ? { open: '' } : {}, [ctx.el('summary', { text: title })].concat(children));
    return d;
  }

  /** "B7: ...some text [Joe] more..." */
  function place(x) { return x.where + ': ' + (x.before || '') + '[' + (x.match || '') + ']' + (x.after || ''); }

  function list(ctx, lines) { return ctx.el('ul', {}, lines.map(function (t) { return ctx.el('li', { text: t }); })); }

  /** Long lists are shown a part at a time, so the panel stays quick. */
  function longList(ctx, items, draw) {
    var box = ctx.el('div', {}), shown = 0;
    (function more() {
      items.slice(shown, shown + 50).forEach(function (x) { box.appendChild(draw(x)); });
      shown += 50;
      if (shown >= items.length) return;
      var b = ctx.button('Show 50 more (' + (items.length - shown) + ' left)', function () { b.remove(); more(); });
      box.appendChild(b);
    })();
    return box;
  }

  var BLOCKER_TEXT = {
    original: 'A name, ID or email from this project', email: 'An email address', ssn: 'Looks like a Social Security number',
    format: 'Words inside a number format', 'hidden-value': 'A value the cell does not show'
  };

  /** Warnings as text, for the first review and for the check before a download. */
  function warningList(ctx, leak, nameOf, extra) {
    return leak.warnings.map(function (w) {
      var where = nameOf(w) + (w.col < 0 ? ', tab name' : ', column ' + PiiCore.columnLetter(w.col));
      return ctx.el('div', { cls: 'finding' }, [ctx.el('strong', { text: where })].concat(w.kinds.map(function (k) {
        return ctx.el('div', {}, [ctx.p(k.text + ' (' + k.count + '). ' + (k.detail || ''))].concat(k.examples.length ? [list(ctx, k.examples.map(place))] : []));
      }), extra ? extra(w) : []));
    });
  }

  return { count: count, withAccess: withAccess, setBusy: setBusy, check: check, select: select, details: details, place: place, list: list, longList: longList, warningList: warningList, BLOCKER_TEXT: BLOCKER_TEXT };
})();
