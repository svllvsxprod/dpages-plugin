// Compare Markdown source, including whitespace. Bound work on pasted documents by
// aligning lines first and treating very large unmatched blocks as replacements.
export function descriptionDiff(before, after) {
  let budget = 1_000_000;
  function compare(oldText, newText, lines) {
    const chunks = [];
    function add(kind, text) {
      if (!text) return;
      if (chunks.at(-1)?.kind === kind) chunks.at(-1).text += text;
      else chunks.push({ kind, text });
    }
    const split = text => text.match(lines ? /[^\n]*\n|[^\n]+$/g : /[\p{L}\p{M}\p{N}_]+|\s+|[^\s]/gu) || [];
    const a = split(oldText), b = split(newText);
    let i = 0, endA = a.length, endB = b.length;
    while (i < endA && a[i] === b[i]) i++;
    add('same', a.slice(0, i).join(''));
    while (endA > i && endB > i && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
    const width = endB - i + 1, size = (endA - i + 1) * width, start = i;
    let j = i;
    function replace(nextI, nextJ) {
      const removed = a.slice(i, nextI).join(''), added = b.slice(j, nextJ).join('');
      if (lines && removed && added) {
        // A rewrite often shares only spaces or punctuation. Show it as a block
        // replacement instead of weaving two unrelated paragraphs together.
        const words = compare(removed, added, false);
        const shared = words.reduce((n, chunk) =>
          n + (chunk.kind === 'same' ? chunk.text.replace(/\s/g, '').length : 0), 0);
        if (shared * 3 < Math.min(removed.trim().length, added.trim().length)) {
          add('del', removed);
          add('ins', added);
        } else {
          for (const chunk of words) add(chunk.kind, chunk.text);
        }
      } else { add('del', removed); add('ins', added); }
      i = nextI;
      j = nextJ;
    }
    if (size <= budget && endA > i && endB > j) {
      budget -= size;
      const lengths = new Uint32Array(size);
      const at = (x, y) => (x - start) * width + y - start;
      for (let x = endA - 1; x >= start; x--) {
        for (let y = endB - 1; y >= start; y--) {
          lengths[at(x, y)] = a[x] === b[y] ? 1 + lengths[at(x + 1, y + 1)]
            : Math.max(lengths[at(x + 1, y)], lengths[at(x, y + 1)]);
        }
      }
      let x = i, y = j;
      while (x < endA && y < endB) {
        if (a[x] === b[y]) {
          replace(x, y);
          add('same', a[i++]);
          j++;
          x++; y++;
        } else if (lengths[at(x + 1, y)] >= lengths[at(x, y + 1)]) x++;
        else y++;
      }
    }
    replace(endA, endB);
    add('same', a.slice(endA).join(''));
    return chunks;
  }
  return compare(before, after, true);
}
