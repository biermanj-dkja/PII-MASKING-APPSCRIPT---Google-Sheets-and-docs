/** Google Docs: the open document, and its key page (the last page of the last tab). */

var KEY_PAGE_MARK = 'pmu-key-record';

function host_() {
  return {
    kind: 'docs',
    ui: function () { return DocumentApp.getUi(); },
    fileId: function () { return DocumentApp.getActiveDocument().getId(); },
    findKeyRecords: findKeyPages_,
    writeKeyRecord: writeKeyPage_
  };
}

/** Every document tab, nested ones included, in reading order. */
function allDocTabs_() {
  var out = [];
  (function walk(tabs) {
    tabs.forEach(function (tab) {
      if (tab.getType() === DocumentApp.TabType.DOCUMENT_TAB) out.push({ title: tab.getTitle(), doc: tab.asDocumentTab() });
      walk(tab.getChildTabs());
    });
  })(DocumentApp.getActiveDocument().getTabs());
  return out;
}

function findKeyPages_() {
  var records = [], problems = [];
  allDocTabs_().forEach(function (tab) {
    var where = 'the key page in the tab "' + tab.title + '"';
    var body = tab.doc.getBody();
    var known = {};
    tab.doc.getNamedRanges(KEY_PAGE_MARK).forEach(function (mark) {
      var page = readKeyPage_(body, mark.getRange());
      if (!page) {
        problems.push({ place: where, reason: 'It started as a key record, but it was edited or holds something else.' });
        return;
      }
      for (var i = page.first; i <= page.last; i++) known[i] = true;
      records.push({ record: page.record, place: { tabTitle: tab.title, firstChild: page.first, lastChild: page.last } });
    });
    for (var i = 0; i < body.getNumChildren(); i++) {
      var child = body.getChild(i);
      if (!known[i] && child.getType() === DocumentApp.ElementType.PARAGRAPH && child.asParagraph().getText().trim() === KeyRecord.TITLE && !problems.length) {
        problems.push({ place: where, reason: 'It has the title of a key record, but this add-on does not recognize it.' });
      }
    }
  });
  return { records: records, problems: problems };
}

/** { record, first, last } or null if the marked page holds anything besides exactly one key record. */
function readKeyPage_(body, range) {
  var parts = range.getRangeElements();
  if (parts.length < 6) return null;
  var first = null, lines = [];
  for (var i = 0; i < parts.length; i++) {
    var element = parts[i].getElement();
    if (parts[i].isPartial() || element.getType() !== DocumentApp.ElementType.PARAGRAPH) return null;
    var p = element.asParagraph();
    if (p.getParent().getType() !== DocumentApp.ElementType.BODY_SECTION || p.getPositionedImages().length) return null;
    var at = body.getChildIndex(p);
    if (first === null) first = at;
    if (at !== first + i) return null;
    if (i === 0) {
      if (p.getNumChildren() !== 1 || p.getChild(0).getType() !== DocumentApp.ElementType.PAGE_BREAK) return null;
      continue;
    }
    if (p.getNumChildren() !== 1 || p.getChild(0).getType() !== DocumentApp.ElementType.TEXT) return null;
    var text = p.editAsText(), content = p.getText();
    var badLink = text.getTextAttributeIndices().some(function (at) { var url = text.getLinkUrl(at); return url && content.indexOf(url) === -1; });
    if (badLink) return null;
    lines.push(content);
  }
  var last = first + parts.length - 1;
  // Text typed after the record would share its page, so it must not be skipped without asking.
  for (var j = last + 1; j < body.getNumChildren(); j++) {
    var after = body.getChild(j);
    if (after.getType() !== DocumentApp.ElementType.PARAGRAPH || after.asParagraph().getNumChildren() || after.asParagraph().getPositionedImages().length) return null;
  }
  var record = KeyRecord.fromLines(lines);
  return record ? { record: record, first: first, last: last } : null;
}

function writeKeyPage_(record) {
  var tabs = allDocTabs_();
  var old = null;
  tabs.forEach(function (tab) {
    tab.doc.getNamedRanges(KEY_PAGE_MARK).forEach(function (mark) { old = { tab: tab, mark: mark }; });
  });
  var target = (old ? old.tab : tabs[tabs.length - 1]).doc;
  var body = target.getBody();
  var oldParagraphs = old ? old.mark.getRange().getRangeElements().map(function (e) { return e.getElement(); }) : [];

  if (record.projects.length) {
    var builder = target.newRange();
    // Add the new page first: Docs refuses to remove the last paragraph of a document.
    builder.addElement(body.appendPageBreak().getParent());
    KeyRecord.toLines(record).forEach(function (line) {
      var p = body.appendParagraph(line);
      p.setHeading(DocumentApp.ParagraphHeading.NORMAL);
      builder.addElement(p);
    });
    target.addNamedRange(KEY_PAGE_MARK, builder.build());
  } else {
    body.appendParagraph('');
  }
  if (old) old.mark.remove();
  oldParagraphs.forEach(function (p) { p.removeFromParent(); });
}
