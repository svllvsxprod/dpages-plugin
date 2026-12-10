import { defaultSplitMode, isArchiveGroup, settlementGroups as groups } from './finance-groups.js';
const moneyFields = {
  received: 'Получено всего', maxim: 'Максим получил', dima: 'Дима получил',
  contract: 'Договор', remaining: 'Осталось', planMaxim: 'План Максиму', planDima: 'План Диме'
};
const amountFormat = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 3 });

function amount(value) {
  return value == null ? '—' : amountFormat.format(value);
}

function totalFor(rows, key) {
  const known = rows.flatMap(row => row[key] == null ? [] : [Math.round(row[key] * 1000)]);
  return known.length ? known.reduce((sum, value) => sum + value, 0) / 1000 : null;
}

export function totals(rows) {
  return Object.fromEntries(Object.keys(moneyFields).map(key => [key, totalFor(rows, key)]));
}

export function projectedBalance(rows) {
  const cents = value => Math.round(value * 100);
  let total = 0, maxim = 0, dima = 0, unallocated = 0;
  let hasBalance = false, hasUnallocated = false;

  for (const row of rows) {
    if (row.remaining == null) continue;
    hasBalance = true;
    const remaining = cents(row.remaining);
    total += remaining;
    let maximShare;
    if (row.splitMode === 'half') {
      maximShare = Math.sign(remaining) * Math.round(Math.abs(remaining) / 2);
    } else if (row.splitMode === 'dima') {
      maximShare = 0;
    } else if (row.splitMode === 'maxim') {
      maximShare = remaining;
    } else if (row.splitMode === 'manual' && row.received > 0 &&
        row.maxim != null && row.dima != null && row.maxim >= 0 && row.dima >= 0 &&
        cents(row.maxim) + cents(row.dima) === cents(row.received)) {
      // Integer products can exceed Number's exact range even for valid individual amounts.
      const denominator = BigInt(cents(row.received));
      const numerator = BigInt(Math.abs(remaining)) * BigInt(cents(row.maxim));
      maximShare = Math.sign(remaining) * Number((2n * numerator + denominator) / (2n * denominator));
    } else {
      unallocated += remaining;
      if (remaining !== 0) hasUnallocated = true;
      continue;
    }
    maxim += maximShare;
    dima += remaining - maximShare;
  }
  return hasBalance ? { total, maxim, dima, unallocated: hasUnallocated ? unallocated : null } : null;
}

export function paidAmounts(rows) {
  const { maxim, dima } = totals(rows);
  const known = [maxim, dima].filter(value => value != null);
  const total = known.length ? known.reduce((sum, value) => sum + Math.round(value * 1000), 0) / 1000 : null;
  return { total, maxim, dima };
}

function balanceFigure(h, label, rubles) {
  return h('div', { class: 'finance-stat' }, h('dt', {}, label),
    h('dd', {}, amount(rubles), rubles != null && h('small', {}, ' ₽')));
}

function paidSummary(ctx, rows) {
  const { h } = ctx;
  const paid = paidAmounts(rows);
  return h('section', { class: 'finance-balance', 'aria-labelledby': 'finance-paid-title' },
    h('h2', { id: 'finance-paid-title' }, 'Уже выплачено'),
    h('dl', { class: 'finance-balance-figures' },
      balanceFigure(h, 'Всего выплачено', paid.total), balanceFigure(h, 'Максиму', paid.maxim), balanceFigure(h, 'Диме', paid.dima)),
    h('p', {}, 'Сумма выплат Диме и Максиму за всё время, включая архив. По данным столбца «Получили».'));
}

function contractBalance(ctx, rows, archived = false) {
  const headingId = archived ? 'archive-balance-title' : 'finance-balance-title';
  const { h } = ctx;
  const balance = projectedBalance(rows);
  const stat = (label, value) => balanceFigure(h, label, value / 100);
  return h('section', { class: 'finance-balance', 'aria-labelledby': headingId },
    h('h2', { id: headingId }, archived ? 'Осталось получить по архивным договорам' : 'Осталось получить по договорам'),
    balance && h('dl', { class: 'finance-balance-figures' },
      stat('Общий остаток', balance.total), stat('Максиму', balance.maxim), stat('Диме', balance.dima),
      balance.unallocated != null && stat('Не распределено', balance.unallocated)),
    h('p', {}, balance
      ? 'Прогноз по столбцу «Осталось». При ручном распределении берём пропорцию уже полученных денег, если обе доли указаны и сходятся с поступлением.'
      : 'Заполните остаток по договору, чтобы увидеть прогноз для каждого участника.'));
}

function parseMoney(raw) {
  const value = raw.trim().replace(/[ \u00a0\u202f]/g, '').replace(',', '.');
  if (!value) return null;
  if (!/^-?\d+(?:\.\d{1,2})?$/.test(value) || !Number.isSafeInteger(Math.round(Number(value) * 100))) {
    throw new Error('Введите сумму в рублях с точностью до копеек.');
  }
  return Number(value);
}

function summary(ctx, values) {
  const { h } = ctx;
  function stat(key, cls) {
    return h('div', { class: 'finance-stat ' + cls }, h('dt', {}, moneyFields[key]),
      h('dd', {}, amount(values[key]), values[key] != null && h('small', {}, ' ₽')));
  }
  return h('dl', { class: 'finance-summary', 'aria-label': 'Сводка по финансам' },
    stat('received', 'primary-stat'), stat('contract', ''), stat('remaining', ''));
}

function editor(ctx, item, initialGroup, focusField, close, committed) {
  const { h } = ctx;
  const controls = {};
  const isNew = !item;
  const defaultGroup = item?.group || initialGroup;
  const form = h('form', { class: 'finance-editor', 'aria-label': isNew ? 'Новая строка расчётов' : 'Редактировать строку расчётов' });
  const error = h('p', { class: 'form-error', hidden: true, role: 'alert' });
  const field = (key, title, type, options = []) => {
    let input;
    if (type === 'select') {
      input = h('select', { name: key }, options.map(([value, label]) => h('option', { value }, label)));
    } else if (type === 'textarea') {
      input = h('textarea', { name: key, rows: 2, maxlength: 4000 });
    } else {
      input = h('input', { name: key, type: 'text', inputmode: type === 'money' ? 'decimal' : null,
        required: key === 'title', maxlength: type === 'money' ? 24 : 150, placeholder: type === 'money' ? '—' : null });
    }
    input.value = item?.[key] ?? '';
    controls[key] = input;
    return h('label', { class: 'finance-field field-' + key }, h('span', {}, title, type === 'money' && ' · ₽'), input);
  };
  const choice = field('group', 'Раздел', 'select', groups);
  const split = field('splitMode', 'Распределение поступлений', 'select', [
    ['half', '50 / 50'], ['dima', '100% Диме'], ['maxim', '100% Максиму'], ['manual', 'Вручную']
  ]);
  const balance = field('balanceMode', 'Расчёт остатка', 'select', [
    ['auto', 'Договор минус получено'], ['manual', 'Вручную']
  ]);
  const notes = field('comment', 'Комментарий', 'textarea');
  const title = field('title', 'Проект', 'text');
  const numbers = Object.fromEntries(Object.entries(moneyFields).map(([key, label]) => [key, field(key, label, 'money')]));
  controls.group.value = defaultGroup;
  controls.splitMode.value = item?.splitMode || defaultSplitMode(defaultGroup);
  controls.balanceMode.value = item?.balanceMode || 'auto';

  // Inputs under formulas follow their base values. Preserve source blanks until a base or mode is edited.
  function updateDerived(changeSplit, changeBalance) {
    const mode = controls.splitMode.value;
    controls.maxim.readOnly = controls.dima.readOnly = mode !== 'manual';
    controls.remaining.readOnly = controls.balanceMode.value !== 'manual';
    const set = (key, value) => { controls[key].value = value == null ? '' : String(value).replace('.', ','); };
    try {
      const received = parseMoney(controls.received.value);
      if (changeSplit && mode !== 'manual') {
        const value = received ?? 0;
        for (const recipient of ['maxim', 'dima']) {
          const fullShare = recipient === mode ? value : (item?.[recipient] == null ? null : 0);
          set(recipient, mode === 'half' ? value / 2 : fullShare);
        }
      }
      if (changeBalance && controls.remaining.readOnly) {
        const contract = parseMoney(controls.contract.value);
        set('remaining', Math.max(Math.round((contract ?? 0) * 100) - Math.round((received ?? 0) * 100), 0) / 100);
      }
    } catch { /* Keep the last valid preview while a number is being entered. */ }
  }
  controls.received.addEventListener('input', () => updateDerived(true, true));
  controls.contract.addEventListener('input', () => updateDerived(false, true));
  let splitChosen = false;
  controls.splitMode.addEventListener('change', () => {
    splitChosen = true;
    updateDerived(true, false);
  });
  controls.balanceMode.addEventListener('change', () => updateDerived(false, true));
  controls.group.addEventListener('change', () => {
    if (isNew && !splitChosen) {
      controls.splitMode.value = defaultSplitMode(controls.group.value);
      updateDerived(true, false);
    }
  });
  updateDerived(isNew, isNew);
  const save = h('button', { type: 'submit', class: 'btn primary' }, ctx.icon('check', 17), 'Сохранить');
  const actions = h('div', { class: 'finance-editor-actions' });
  if (item) {
    actions.append(h('button', { type: 'button', class: 'finance-remove', title: 'Удалить строку', 'aria-label': 'Удалить строку ' + item.title,
      onClick: () => ctx.confirmAction('Удалить строку?', 'Проект «' + item.title + '» исчезнет из финансовой таблицы.', async () => {
        await ctx.api('/api/settlements/' + encodeURIComponent(item.id), { method: 'DELETE', body: { revision: item.revision } });
        await committed('Строка удалена');
      }) }, ctx.icon('trash', 17), 'Удалить'));
  }
  const cancel = ctx.button('Отмена', null, close, 'secondary');
  actions.append(cancel, save);
  form.append(
    h('div', { class: 'finance-edit-top' }, h('h3', {}, isNew ? 'Новый проект в расчётах' : 'Редактирование строки')),
    h('div', { class: 'finance-fields finance-main-fields' }, title, choice),
    h('div', { class: 'finance-fields finance-money-fields' }, numbers.received, numbers.contract, numbers.remaining, balance),
    h('div', { class: 'finance-fields finance-split-fields' }, split, numbers.maxim, numbers.dima),
    h('div', { class: 'finance-fields finance-plan-fields' }, numbers.planMaxim, numbers.planDima, notes), error, actions);
  form.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.defaultPrevented || save.disabled) return;
    // An open picker owns Escape, including options rendered in its top layer.
    const select = event.target.closest('select');
    if (select && (!CSS.supports('selector(:open)') || select.matches(':open'))) return;
    event.preventDefault();
    close();
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (save.disabled) return;
    error.hidden = true;
    const values = {};
    for (const [key, input] of Object.entries(controls)) {
      try {
        if (!(key in moneyFields)) values[key] = input.value.trim();
        else if (input.readOnly) values[key] = input.value ? Number(input.value.replace(',', '.')) : null;
        else values[key] = parseMoney(input.value);
      }
      catch (err) {
        input.focus(); error.textContent = moneyFields[key] + '. ' + err.message; error.hidden = false; return;
      }
    }
    save.disabled = cancel.disabled = true;
    try {
      const saved = await ctx.api('/api/settlements' + (item ? '/' + encodeURIComponent(item.id) : ''), {
        method: item ? 'PUT' : 'POST', body: item ? { ...values, revision: item.revision } : values
      });
      const moved = item && isArchiveGroup(item.group) !== isArchiveGroup(values.group);
      await committed(moved ? (isArchiveGroup(values.group) ? 'Проект перенесён в архив' : 'Проект возвращён в активные') :
        isNew ? 'Строка добавлена' : 'Изменения сохранены', moved || isNew ? saved.id : null);
    } catch (err) {
      error.hidden = false; error.textContent = err.message;
      if (err.status === 409) {
        error.append(' ', h('button', { class: 'finance-refresh', type: 'button', onClick: () => ctx.reload().catch(failed => ctx.notify(failed.message)) }, 'Загрузить актуальную строку'));
      } else { save.disabled = false; }
      cancel.disabled = false;
    }
  });
  requestAnimationFrame(() => {
    if (!form.isConnected) return;
    const target = controls[focusField] || controls.title;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: 'nearest' });
  });
  return form;
}

export function financePage(ctx) {
  const { h, data } = ctx;
  const allRows = data.settlements || [];
  const activeRows = allRows.filter(row => !isArchiveGroup(row.group));
  const archivedRows = allRows.filter(row => isArchiveGroup(row.group));
  const previousPage = document.querySelector('.finance-page');
  const archiveLink = ctx.projectFilter === 'archive';
  const jumpToArchive = archiveLink && previousPage?.dataset.archiveLink !== 'true';
  const page = h('section', { class: 'finance-page', 'data-archive-link':String(archiveLink) });
  let activeEditor = null;
  function closeEditor(restore = true) {
    if (!activeEditor) return;
    const { host, trigger } = activeEditor;
    host.remove(); activeEditor = null;
    if (restore && trigger?.isConnected) trigger.focus({ preventScroll: true });
  }
  async function committed(message, revealId) {
    closeEditor(false);
    try {
      await ctx.reload();
      if (revealId) {
        const row = document.querySelector('.finance-data-row[data-id="' + CSS.escape(revealId) + '"]');
        if (row) {
          const archive = row.closest('details');
          if (archive) archive.open = true;
          const group = row.closest('tbody');
          if (group.classList.contains('folded')) group.querySelector('.finance-group-toggle').click();
          row.querySelector('.finance-project-name').focus({preventScroll:true});
          row.scrollIntoView({block:'center'});
        }
      }
      ctx.notify(message);
    }
    catch { ctx.notify(message + '. Обновите страницу, чтобы увидеть изменения.'); }
  }
  function openEditor(item, group, key, insertAt, trigger) {
    if (activeEditor) {
      if (activeEditor.item === item && activeEditor.group === group) {
        activeEditor.host.querySelector('[name="' + key + '"]')?.focus();
      } else { ctx.notify('Сохраните текущую строку или нажмите «Отмена».'); activeEditor.host.scrollIntoView({ block: 'center' }); }
      return;
    }
    const form = editor(ctx, item, group, key, closeEditor, committed);
    const host = h('tr', { class: 'finance-edit-row' }, h('td', { colspan: 7 }, form));
    activeEditor = { host, item, group, trigger };
    insertAt.after(host);
  }
  function action(label, className, callback, ...children) {
    return h('button', { type: 'button', class: className, title: label, 'aria-label': label,
      onClick: e => callback(e.currentTarget) }, ...children);
  }
  const groupHeaders = new Map();
  const add = ctx.button('Добавить строку', 'plus', e => {
    const group = 'shared';
    const { header, expand } = groupHeaders.get(group);
    expand(); openEditor(null, group, 'title', header, e.currentTarget);
  });
  page.append(h('div', { class: 'finance-heading' }, h('h1', { class: 'page-title' }, 'Финансы'), add),
    summary(ctx, { received:totalFor(allRows, 'received'), contract:totalFor(activeRows, 'contract'), remaining:totalFor(activeRows, 'remaining') }));
  function splitCell(line1, line2, isPlan) {
    const key1 = isPlan ? 'План Максиму' : 'Максим получил';
    const key2 = isPlan ? 'План Диме' : 'Дима получил';
    const wide = [line1,line2].some(line => line.textContent.length > 8);
    return h('td', { class: 'finance-split-cell' + (wide ? ' wide-amount' : '') }, h('span', { class: 'finance-mobile-label' }, isPlan ? 'По плану' : 'Получили'),
      h('div', { class: 'finance-person' }, h('abbr', { class: 'person-maxim', title: key1 }, 'М'), h('span',{class:'finance-person-name'},'Максим'), line1),
      h('div', { class: 'finance-person' }, h('abbr', { class: 'person-dima', title: key2 }, 'Д'), h('span',{class:'finance-person-name'},'Дима'), line2));
  }
  function valueCell(child, key) {
    return h('td', { class: 'finance-number-cell value-' + key },
      h('span', { class: 'finance-mobile-label' }, moneyFields[key]), child);
  }
  function totalRow(label, vals, cls) {
    const plain = key => h('span', { class: 'finance-number' }, amount(vals[key]));
    return h('tr', { class: cls }, h('th', { scope: 'row', class: 'finance-name-cell' }, label),
      ...['received', 'contract', 'remaining'].map(key => valueCell(plain(key), key)),
      splitCell(plain('maxim'), plain('dima'), false), splitCell(plain('planMaxim'), plain('planDima'), true), h('td', { class: 'finance-tools-cell' }));
  }
  function ledger(rows, archive) {
    const table = h('table', { class: 'finance-table', 'aria-label': archive ? 'Архив проектов в рублях' : 'Расчёты по проектам в рублях' });
    table.append(h('colgroup', {}, ['project', 'money', 'money', 'money', 'split', 'split', 'action'].map(col => h('col', { class: 'col-' + col }))),
      h('thead', {}, h('tr', {}, ['Проект', 'Получено', 'Договор', 'Осталось', 'Получили', 'По плану', ''].map(label => h('th', { scope: 'col' }, label)))));
    for (const [group, label] of groups) {
      if (isArchiveGroup(group) !== archive) continue;
      const sectionRows = rows.filter(item => item.group === group);
      const old = previousPage?.querySelector('tbody[data-group="' + group + '"]');
      const populated = sectionRows.length > 0;
      const expanded = old && Boolean(old.querySelector('.finance-data-row')) === populated
        ? !old.classList.contains('folded') : populated && !group.endsWith('_pending');
      const body = h('tbody', { class: expanded ? 'finance-group' : 'finance-group folded', 'data-group': group });
      const header = h('tr', { class: 'finance-group-heading' });
      const expand = () => { toggle.setAttribute('aria-expanded', 'true'); body.classList.remove('folded'); };
      const toggle = h('button', { class: 'finance-group-toggle', type: 'button', 'aria-expanded': String(expanded),
        onClick: () => {
          if (activeEditor && activeEditor.group === group) { ctx.notify('Завершите редактирование строки.'); return; }
          toggle.setAttribute('aria-expanded', String(!body.classList.toggle('folded')));
        } }, ctx.icon('chevron', 17), label, h('span', { class: 'finance-count' }, sectionRows.length));
      const groupAdd = action('Добавить строку в раздел «' + label + '»', 'finance-group-add',
        trigger => { expand(); openEditor(null, group, 'title', header, trigger); }, ctx.icon('plus', 17));
      header.append(h('th', { colspan: 7, scope: 'rowgroup' }, h('div', { class: 'finance-group-bar' }, toggle, groupAdd)));
      groupHeaders.set(group, { header, expand }); body.append(header);
      for (const item of sectionRows) {
        const tr = h('tr', { class: 'finance-data-row', 'data-id':item.id });
        function edit(key, text, cls = 'finance-money-button') {
          const label = key === 'title' ? 'Редактировать проект ' + item.title : (moneyFields[key] || 'Комментарий') + ' · ' + item.title;
          return action(label, cls, trigger => openEditor(item, group, key, tr, trigger), text);
        }
        const figure = key => edit(key, amount(item[key]), 'finance-money-button' + (item[key] == null ? ' blank' : ''));
        tr.append(h('th', { scope: 'row', class: 'finance-name-cell' }, edit('title', item.title, 'finance-project-name'),
          item.comment && edit('comment', item.comment, 'finance-comment')),
          ...['received', 'contract', 'remaining'].map(key => valueCell(figure(key), key)),
          splitCell(figure('maxim'), figure('dima'), false), splitCell(figure('planMaxim'), figure('planDima'), true),
          h('td', { class: 'finance-tools-cell' }, edit('title', ctx.icon('edit', 16), 'finance-pencil')));
        body.append(tr);
      }
      if (sectionRows.length) body.append(totalRow('Итого по разделу', totals(sectionRows), 'finance-subtotal'));
      else body.append(h('tr', { class: 'finance-no-rows' }, h('td', { colspan: 7 }, 'В этом разделе пока нет проектов.')));
      table.append(body);
    }
    table.append(h('tfoot', {}, totalRow(archive ? 'Итого по архиву' : 'Итого по активным проектам', totals(rows), 'finance-grandtotal')));
    return h('div', { class:'finance-ledger' }, table);
  }
  page.append(h('div', { class: 'finance-ledger-title' }, h('h2', {}, 'Активные проекты'), h('span', {}, 'Суммы в рублях')), ledger(activeRows, false));
  const noteButton = action(data.settlementNote ? 'Редактировать примечание' : 'Добавить примечание', 'finance-note-edit', () => {
    if (activeEditor) { ctx.notify('Сначала завершите редактирование строки.'); return; }
    ctx.dialog('Общее примечание', [{ type: 'textarea', name: 'note', label: 'Примечание к расчётам', value: data.settlementNote || '', maxLength: 4000 }], async values => {
      await ctx.api('/api/settlement-note', { method: 'PUT', body: { note: values.note, revision: data.settlementNoteRevision ?? 0 } });
      await committed('Примечание сохранено');
    });
  }, ctx.icon(data.settlementNote ? 'edit' : 'plus', 16), data.settlementNote ? 'Изменить' : 'Добавить примечание');
  page.append(h('aside', { class: 'finance-source-note', 'aria-label': 'Общее примечание' }, ctx.icon('note', 18),
    h('div', { class: 'finance-note-copy' }, h('h3', {}, 'Примечание'), data.settlementNote && h('p', {}, data.settlementNote)), noteButton));
  const previousArchive = previousPage?.querySelector('.finance-archive');
  const archive = h('details', {class:'finance-archive', open:jumpToArchive || (previousArchive?.open ?? archivedRows.length > 0)},
    h('summary', {onClick:event => {
      if (archive.open && activeEditor && isArchiveGroup(activeEditor.group)) {
        event.preventDefault();
        ctx.notify('Завершите редактирование строки.');
      }
    }}, ctx.icon('chevron', 20), 'Архив проектов', h('span', {class:'finance-count'}, archivedRows.length)),
    ledger(archivedRows, true),
    archivedRows.some(row => row.remaining != null && row.remaining !== 0) && contractBalance(ctx, archivedRows, true));
  page.append(contractBalance(ctx, activeRows), paidSummary(ctx, allRows), archive);
  if (jumpToArchive) requestAnimationFrame(() => { if (archive.isConnected) archive.scrollIntoView(); });
  return page;
}
