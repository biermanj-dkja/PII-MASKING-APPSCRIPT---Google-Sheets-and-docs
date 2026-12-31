// Collecting values and giving each one a label.
// Copied unchanged from the browser app (app.js) unless a comment says "Changed for the add-ons".

function splitGroupId(type, norm) {
  return type + '\u0000' + norm;
}

/**
 * Collects the values seen during masking and gives each one a label.
 * Spellings that differ only by capitalization or spaces share one record,
 * unless the user un-merged that group (splitGroups), in which case each exact
 * spelling gets its own record.
 */
function KeyBuilder(emailDomain, splitGroups, reuseEntries) {
  this.emailDomain = emailDomain;
  // A copy, so groups that a reused key already keeps apart can be added without changing the user's choices.
  this.splitGroups = new Set(splitGroups || []);
  this.lockedGroups = new Set(); // groups a reused key already lists as separate values; they can't be merged
  this.records = {};
  this.seq = 0;
  for (let i = 0; i < LABEL_TYPES.length; i++) this.records[LABEL_TYPES[i]] = new Map();
  if (reuseEntries && reuseEntries.length) this.seed(reuseEntries);
}

/**
 * Key reuse (spec "Placeholder labels" and Mode 1 "Reuse an existing key"): every entry of the
 * reused key becomes a record that keeps its label and its original, so earlier masked files
 * still restore the same way. A value in this file that matches one of them (ignoring
 * capitalization and spaces, as usual) gets that label; new values get new labels, numbered on
 * from the highest existing number for each type. Spellings a reused key already lists as
 * separate entries (such as "Joe" and "JOE") stay separate.
 */
KeyBuilder.prototype.seed = function (entries) {
  const self = this;
  const perGroup = new Map();
  entries.forEach(function (e) {
    const id = splitGroupId(e.type, displayForm(e.original).toLowerCase());
    perGroup.set(id, (perGroup.get(id) || 0) + 1);
  });
  perGroup.forEach(function (n, id) {
    if (n > 1) {
      self.lockedGroups.add(id);
      self.splitGroups.add(id);
    }
  });
  const seenForms = new Map();
  entries.forEach(function (e) {
    const form = displayForm(e.original);
    const k = self.recordKey(e.type, form);
    const formId = e.type + '\u0000' + k;
    if (seenForms.has(formId)) {
      throw new UserError('This key can\'t be reused, because two of its entries (' + seenForms.get(formId) + ' and ' + e.label +
        ') stand for the same value written with different spaces. The key may have been edited. Use the key as it was downloaded, or mask without reusing it.');
    }
    seenForms.set(formId, e.label);
    self.records[e.type].set(k, {
      type: e.type,
      norm: form.toLowerCase(),
      counts: new Map(),
      order: self.seq++,
      label: e.label,
      reused: { original: e.original, variants: (e.variants || [e.original]).slice() }
    });
  });
};

KeyBuilder.prototype.recordKey = function (type, form) {
  const norm = form.toLowerCase();
  if (this.splitGroups.has(splitGroupId(type, norm))) return norm + '\u0001' + form;
  return norm;
};

KeyBuilder.prototype.see = function (type, raw) {
  const form = displayForm(raw);
  if (form === '') return;
  const k = this.recordKey(type, form);
  let rec = this.records[type].get(k);
  if (!rec) {
    rec = { type: type, norm: form.toLowerCase(), counts: new Map(), order: this.seq++, label: null };
    this.records[type].set(k, rec);
  }
  rec.counts.set(form, (rec.counts.get(form) || 0) + 1);
};

/** Adds a value only if the key doesn't have it yet (so it never changes an existing value's spellings). */
KeyBuilder.prototype.ensure = function (type, raw) {
  const form = displayForm(raw);
  if (form === '') return;
  if (!this.records[type].has(this.recordKey(type, form))) this.see(type, raw);
};

KeyBuilder.prototype.maxNumber = function (type) {
  let max = 0;
  this.records[type].forEach(function (rec) {
    if (rec.label) {
      const n = labelNumber(type, rec.label);
      if (n > max) max = n;
    }
  });
  return max;
};

/**
 * The label numbers given out so far for the loaded file (build step 8), so a value keeps its
 * label when the file is masked again. Without this, a masked file downloaded before a leak fix
 * and a key downloaded after it would restore the wrong names. It is kept only in this tab's memory.
 *   numbers: "type, value" -> number     max: the highest number used so far for each type
 *   originals: "type, number" -> the original that label stands for. It never changes, even if
 *              another spelling becomes more common later. Only a reused key's label can replace it.
 */
function freshLabelMemory() {
  return { numbers: new Map(), originals: new Map(), max: {} };
}

/**
 * Gives every new value a label. A value that already had one while this file was loaded gets
 * the same number again. Other numbers are new: after the highest number used so far, and
 * handed out in shuffled order, not row order. A number never goes to a different value, and
 * its label keeps the original it first stood for.
 */
KeyBuilder.prototype.assignLabels = function (memory) {
  const mem = memory || freshLabelMemory();
  const self = this;
  LABEL_TYPES.forEach(function (type) {
    const used = new Set();
    self.records[type].forEach(function (rec) { if (rec.label) used.add(labelNumber(type, rec.label)); });
    // Changed for the add-ons: the highest number in the reused key. A remembered number at or
    // below it is not used again, because an older key may have given it to someone else.
    const floor = self.maxNumber(type);
    const fresh = [];
    // The number remembered under a name, but only if its label still stands for this value.
    // (It may not, if a reused key took the number over. An un-merged value must match exactly.)
    function remembered(name, rec, k) {
      const n = mem.numbers.get(type + '\u0000' + name);
      if (n === undefined) return undefined;
      const form = displayForm(mem.originals.get(type + '\u0000' + n));
      return k === (k === rec.norm ? form.toLowerCase() : form.toLowerCase() + '\u0001' + form) ? n : undefined;
    }
    self.records[type].forEach(function (rec, k) {
      if (rec.label) return;
      let n = remembered(k, rec, k);
      // Just un-merged: the spelling the shared label stood for keeps that label.
      if (n === undefined && k !== rec.norm) n = remembered(rec.norm, rec, k);
      if (n === undefined || used.has(n) || n <= floor) {
        fresh.push(rec);
        return;
      }
      used.add(n);
      rec.label = makeLabel(type, n, self.emailDomain);
    });
    shuffle(fresh);
    let next = Math.max(self.maxNumber(type), mem.max[type] || 0) + 1;
    fresh.forEach(function (rec) { rec.label = makeLabel(type, next++, self.emailDomain); });
    mem.max[type] = next - 1;
    self.records[type].forEach(function (rec, k) {
      if (rec.reused && rec.counts.size === 0) return; // only in the reused key, not in this file
      const n = labelNumber(type, rec.label);
      const id = type + '\u0000' + n;
      mem.numbers.set(type + '\u0000' + k, n);
      if (rec.reused || !mem.originals.has(id)) mem.originals.set(id, canonicalOf(rec));
      else rec.original = mem.originals.get(id);
    });
  });
};

KeyBuilder.prototype.labelFor = function (type, raw) {
  const form = displayForm(raw);
  const rec = this.records[type].get(this.recordKey(type, form));
  if (!rec || !rec.label) throw new Error('Internal error: a value was not found in the key while masking.');
  return rec.label;
};

function canonicalOf(rec) {
  if (rec.reused) return rec.reused.original; // a reused key's original never changes
  if (rec.original) return rec.original; // set when this file was masked before: it never changes either
  let best = null;
  let bestCount = -1;
  rec.counts.forEach(function (count, form) { // Map keeps first-seen order, so ties go to the first spelling seen
    if (count > bestCount) { best = form; bestCount = count; }
  });
  return best;
}

/**
 * Every spelling of a record with how often this file has it: [{ form, count, label, fromKey }].
 * For a reused key's entry, the spellings it already lists come first (count 0 if this file
 * doesn't have them), then any new spellings from this file. For a label given out in an
 * earlier masking of this file, its original comes first (count 0 if no longer masked).
 */
function spellingsOf(rec) {
  const out = [];
  const have = new Set();
  if (rec.reused) {
    rec.reused.variants.forEach(function (v) {
      if (have.has(v)) return;
      have.add(v);
      out.push({ form: v, count: rec.counts.get(v) || 0, label: rec.label, fromKey: true });
    });
  } else if (rec.original) {
    have.add(rec.original);
    out.push({ form: rec.original, count: rec.counts.get(rec.original) || 0, label: rec.label, fromKey: false });
  }
  rec.counts.forEach(function (count, form) {
    if (have.has(form)) return;
    have.add(form);
    out.push({ form: form, count: count, label: rec.label, fromKey: false });
  });
  return out;
}

/** How many entries this masking used, per type: new values plus reused entries this file has. */
KeyBuilder.prototype.usedPerType = function () {
  const out = {};
  const self = this;
  LABEL_TYPES.forEach(function (t) {
    out[t] = 0;
    self.records[t].forEach(function (rec) { if (!rec.reused || rec.counts.size > 0) out[t]++; });
  });
  return out;
};

/** Key entries: { type, label, original (canonical spelling), variants }. Sorted by type, then number. */
KeyBuilder.prototype.entries = function () {
  const out = [];
  for (let i = 0; i < LABEL_TYPES.length; i++) {
    const type = LABEL_TYPES[i];
    const list = [];
    this.records[type].forEach(function (rec) {
      list.push({
        type: type,
        label: rec.label,
        original: canonicalOf(rec),
        variants: spellingsOf(rec).map(function (sp) { return sp.form; })
      });
    });
    // Each label's number is read once before sorting (fast with 100,000 entries).
    const numbered = list.map(function (e) { return { e: e, n: labelNumber(type, e.label) }; });
    numbered.sort(function (a, b) { return a.n - b.n; });
    for (let j = 0; j < numbered.length; j++) out.push(numbered[j].e);
  }
  return out;
};

/**
 * Groups to show on the review screen: values seen with more than one spelling.
 * merged: true  -> the spellings share one label (user can un-merge)
 * merged: false -> the user un-merged them; each spelling has its own label
 */
KeyBuilder.prototype.mergeGroups = function () {
  const groups = [];
  const self = this;
  for (let i = 0; i < LABEL_TYPES.length; i++) {
    const type = LABEL_TYPES[i];
    const splitByNorm = new Map();
    this.records[type].forEach(function (rec) {
      if (self.splitGroups.has(splitGroupId(type, rec.norm))) {
        if (!splitByNorm.has(rec.norm)) splitByNorm.set(rec.norm, []);
        splitByNorm.get(rec.norm).push(rec);
        return;
      }
      // Entries of a reused key that this file doesn't use are not shown.
      if (rec.reused && rec.counts.size === 0) return;
      const spellings = spellingsOf(rec);
      if (spellings.length > 1) {
        groups.push({ id: splitGroupId(type, rec.norm), type: type, merged: true, canonical: canonicalOf(rec), spellings: spellings, order: rec.order, reused: !!rec.reused, locked: false });
      }
    });
    splitByNorm.forEach(function (recs, norm) {
      if (!recs.some(function (rec) { return rec.counts.size > 0; })) return;
      recs.sort(function (a, b) { return a.order - b.order; });
      const spellings = recs.map(function (rec) {
        const form = rec.counts.size ? rec.counts.keys().next().value : displayForm(rec.reused.original);
        return { form: form, count: rec.counts.get(form) || 0, label: rec.label, fromKey: !!rec.reused };
      });
      const id = splitGroupId(type, norm);
      groups.push({
        id: id, type: type, merged: false, canonical: null, spellings: spellings, order: recs[0].order,
        reused: recs.some(function (rec) { return !!rec.reused; }), locked: self.lockedGroups.has(id)
      });
    });
  }
  groups.sort(function (a, b) {
    const t = LABEL_TYPES.indexOf(a.type) - LABEL_TYPES.indexOf(b.type);
    return t !== 0 ? t : a.order - b.order;
  });
  return groups;
};
