// Task views live entirely inside the MCP frame. Keep the editor and discussion
// mounted independently so a comment cannot replace unsaved task edits.
const { create, read, leaveTask, richText } = (() => {
  const priorities = [
    ['none', 'Без приоритета'],
    ['low', 'Низкий'],
    ['normal', 'Обычный'],
    ['high', 'Высокий'],
    ['urgent', 'Срочный'],
  ];
  let dirty = () => false;

  function action(label, glyph, fn, cls = '') {
    const b = btn(label, fn, cls);
    b.prepend(icon(glyph));
    return b;
  }
  function focusField(node) {
    if(node.isConnected)node.focus({ preventScroll: true });
  }
  async function locked(region, fn) {
    region.inert = true;
    try {
      return await fn();
    } finally {
      region.inert = false;
    }
  }
  function leaveTask(next) {
    const page = main.querySelector('.dt-page');
    if (!page) return next();
    if (!dirty()) return locked(page, next);
    const warning = main.querySelector('.dt-warning');
    const stay = btn('Продолжить', () => {
      warning.hidden = true;
    });
    warning.replaceChildren(
      el('b', 'Есть несохранённые изменения'),
      row(
        stay,
        btn('Выйти без сохранения', () => locked(page, next)),
      ),
    );
    warning.hidden = false;
    warning.scrollIntoView({ block: 'nearest' });
    focusField(stay);
  }
  function field(label, control) {
    const id = 'dt-' + crypto.randomUUID();
    const name = el('label', label, 'dt-label');
    if (control.matches('input,textarea,select,button')) {
      control.id = id;
      name.htmlFor = id;
    }
    return group('div', 'dt-field', name, control);
  }
  function input(placeholder, value, limit, multi = false) {
    const n = el(multi ? 'textarea' : 'input');
    n.placeholder = placeholder;
    n.value = value || '';
    n.maxLength = limit;
    n.setAttribute('aria-label', placeholder);
    return n;
  }
  function people(selected, prefix = '') {
    const list = el('div', null, 'dt-people');
    for (const name of board.users) {
      const box = el('input');
      box.type = 'checkbox';
      box.value = name;
      box.checked = selected.includes(name);
      box.setAttribute('aria-label', prefix + name);
      const face = avatar(name);
      face.setAttribute('aria-hidden', 'true');
      list.append(group('label', 'dt-person', box, face, el('span', name), icon('check')));
    }
    return list;
  }
  function tagEditor(initial) {
    const draft = input('Добавить тег', '', 2048);
    const chips = el('div', null, 'dt-tags');
    const suggestions = el('div', null, 'dt-tags dt-suggestions');
    const fold = (s) => s.normalize('NFC').trim().toLowerCase();
    const known = new Map([...(board.tags || []), ...initial].map((tag) => [fold(tag), tag]));
    let selected = [...initial];
    const unique = (items) => [...new Map(items.map((s) => [fold(s), known.get(fold(s)) || s])).values()];
    const values = () => unique([...selected, ...draft.value.split(',').map((s) => s.trim()).filter(Boolean)]);
    function validate(items) {
      if (items.length > 32) throw Error('В задаче может быть до 32 тегов.');
      if (items.some((s) => s.length > 40)) throw Error('Сократите каждый тег до 40 символов.');
    }
    function sync(items) {
      selected = [...items];
      for (const tag of selected) known.set(fold(tag), tag);
      draft.value = '';
      paint();
    }
    function update(items) {
      validate(items);
      sync(items);
      draft.dispatchEvent(new Event('change', { bubbles: true }));
      focusField(draft);
    }
    function paint() {
      chips.replaceChildren();
      suggestions.replaceChildren();
      for (const tag of selected) {
        const chip = btn(tag, () => {
          selected = selected.filter((s) => s !== tag);
          paint();
          draft.dispatchEvent(new Event('change', { bubbles: true }));
          focusField(draft);
        }, 'dt-tag');
        chip.append(icon('close'));
        chip.setAttribute('aria-label', 'Убрать тег ' + tag);
        chips.append(chip);
      }
      const used = new Set(selected.map(fold));
      for (const [key, tag] of known) {
        if (used.has(key) || !key.includes(fold(draft.value))) continue;
        const suggestion = btn(tag, () => update([...selected, tag]), 'dt-tag');
        suggestion.setAttribute('aria-label', 'Добавить тег ' + tag);
        suggestions.append(suggestion);
        if (suggestions.childElementCount === 6) break;
      }
    }
    const add = control('Добавить тег', 'plus', () => update(values()), 'dt-icon');
    draft.oninput = paint;
    draft.onkeydown = (e) => {
      if (!e.isComposing && ['Enter', ','].includes(e.key)) {
        e.preventDefault();
        add.click();
      }
    };
    paint();
    return {
      node: group('div', 'dt-tag-editor', chips, group('div', 'dt-field dt-tag-input', draft, add), suggestions),
      values, validate, sync,
    };
  }
  function markdownNode(tag, attrs, ...children) {
    const node = el(tag);
    for (const [key, value] of Object.entries(attrs)) {
      if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2).toLowerCase(), value);
      else if (value != null && value !== false) node.setAttribute(key, value);
    }
    node.append(...children.flat(Infinity));
    if (tag === 'a')
      node.onclick = (e) => {
        e.preventDefault();
        act(() => rpc('ui/open-link', { url: node.href }));
      };
    return node;
  }
  function richText(text, embed, onMention) {
    return renderMarkdown({ members: board.users, h: markdownNode, onMention }, text, embed);
  }
  // Keep both types of popup inside the MCP viewport, including narrow sidebars
  // and the linked-task dialog. Only a mounted popup owns scroll listeners.
  function showPopup(anchor, popup) {
    const host = anchor.closest('dialog') || main;
    if (popup.parentNode === host) return;
    host.append(popup);
    const events = new AbortController();
    const observer = new MutationObserver(() => {
      if (anchor.isConnected && popup.isConnected && !popup.hidden) return;
      observer.disconnect();
      events.abort();
      popup.remove();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    observer.observe(popup, { attributes: true, attributeFilter: ['hidden'] });
    function place() {
      const r = anchor.getBoundingClientRect();
      const below = innerHeight - r.bottom - 12, above = r.top - 12;
      const up = below < 160 && above > below;
      popup.style.left = Math.max(8, Math.min(r.left, innerWidth - popup.offsetWidth - 8)) + 'px';
      popup.style.maxHeight = Math.max(64, Math.min(232, up ? above : below)) + 'px';
      popup.style.top = up ? 'auto' : Math.max(8, r.bottom + 4) + 'px';
      popup.style.bottom = up ? Math.max(8, innerHeight - r.top + 4) + 'px' : 'auto';
    }
    place();
    window.addEventListener('resize', place, { signal: events.signal });
    document.addEventListener('scroll', place, { capture: true, signal: events.signal });
  }
  function mentionField(field) {
    const { menu, insertMention } = mentionControls({ members: board.users, h: markdownNode }, field);
    menu.classList.add('dt-mention-popup');
    for (const type of ['input','compositionend','click']) {
      field.addEventListener(type, () => {
        if (!menu.hidden && field.isConnected && document.activeElement === field) showPopup(field, menu);
      });
    }
    field.insertMention = insertMention;
    return field;
  }
  function mentionActions(event, name) {
    const anchor = event.currentTarget;
    const draft = main.querySelector('.dt-compose-inline > textarea');
    const reply = btn('Упомянуть в комментарии', () => {
      menu.remove();
      draft.insertMention(name);
      draft.scrollIntoView({ block: 'center' });
    });
    const chat = btn('Написать сообщение', () => {
      menu.remove();
      return leaveTask(() => openComms('chat', name));
    });
    chat.disabled = name === board.user;
    const menu = group('div', 'dt-mention-popup', reply, chat);
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', '@' + name);
    for (const item of [reply, chat]) item.setAttribute('role', 'menuitem');
    menu.onmousedown = e => e.preventDefault();
    menu.onfocusout = e => { if (!menu.contains(e.relatedTarget)) menu.remove(); };
    menu.onkeydown = e => {
      if (e.key === 'Escape') {
        e.preventDefault();
        menu.remove();
        focusField(anchor);
      } else if (['ArrowDown', 'ArrowUp'].includes(e.key)) {
        e.preventDefault();
        focusField(!chat.disabled && e.target === reply ? chat : reply);
      }
    };
    showPopup(anchor, menu);
    focusField(reply);
  }
  function taskBody(text, items, id) {
    const attachments = items || [], shown = new Set(), links = el('div', null, 'dt-files');
    const taskUrl = board.url + '?task=' + encodeURIComponent(id) + '&view=full';
    const open = () => rpc('ui/open-link', { url: taskUrl });
    const expectedUser=board.user, expectedOrigin=new URL(board.url).origin;
    const picture = file => {
      shown.add(file.id);
      return inlinePicture(file.name,async()=>{
        const result=await rpc('tools/call',{name:'dpages_task_attachment_preview',arguments:{taskId:id,fileId:file.id,expectedUser,expectedOrigin}});
        return result._meta?.image;
      });
    };
    const content = richText(text, (token, href) => {
      const url = href && new URL(href);
      if (url && url.origin !== new URL(board.url).origin) return;
      const path = url ? url.pathname : token.href;
      let file = attachments.find(f => '/api/tasks/' + encodeURIComponent(id) + '/attachments/' + encodeURIComponent(f.id) === path);
      if (!file && !url && token.type === 'image') {
        let name;
        try { name = decodeURIComponent(path); } catch { return; }
        const matches = attachments.filter(f => f.name === name);
        if (matches.length === 1) file = matches[0];
      }
      if (file) return imageCandidate(file) ? picture(file) : btn(file.name, open);
    }, mentionActions);
    const previews = attachments.filter(f => imageCandidate(f) && !shown.has(f.id)).map(picture);
    for (const item of attachments) {
      const link = action(item.name, 'external', open);
      link.title = 'Открыть вложения в хабе';
      links.append(link);
    }
    return [content, ...previews, links];
  }
  function checklist(initial) {
    const list = el('div', null, 'dt-steps'),
      count = el('span', null, 'dt-count');
    const progress = el('progress');
    progress.setAttribute('aria-label', 'Выполнение чек-листа');
    function update() {
      const done = list.querySelectorAll(':checked').length,
        total = list.children.length;
      count.textContent = total ? done + ' из ' + total : '';
      progress.hidden = !total;
      progress.max = total || 1;
      progress.value = done;
      add.disabled = total >= 80;
    }
    function append(step, focus = false) {
      const box = el('input');
      box.type = 'checkbox';
      box.checked = !!step.done;
      const text = input('Текст пункта', step.text, 300, true);
      text.rows = 1;
      function label() {
        box.setAttribute('aria-label', 'Выполнено · ' + (text.value || 'Новый пункт'));
      }
      label();
      text.oninput = label;
      const remove = action(
        '',
        'close',
        () => {
          line.remove();
          update();
          focusField(add);
        },
        'dt-icon',
      );
      remove.title = 'Убрать пункт';
      remove.setAttribute('aria-label', 'Убрать пункт');
      const line = group('div', 'dt-step', box, text, remove);
      if (step.id) line.dataset.step = step.id;
      text.onkeydown = (e) => {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
          e.preventDefault();
          if (text.value.trim() && !add.disabled) append({}, true);
        }
      };
      list.append(line);
      update();
      if (focus) focusField(text);
    }
    const add = action('Добавить пункт', 'plus', () => append({}, true), 'dt-quiet');
    list.onchange = update;
    for (const step of initial) append(step);
    update();
    return {
      node: group(
        'div',
        'dt-block dt-checks',
        group('div', 'dt-heading', el('h3', 'Чек-лист'), count),
        progress,
        list,
        add,
      ),
      values: () =>
        Array.from(list.children, (line) => ({
          ...(line.dataset.step ? { id: line.dataset.step } : {}),
          text: line.children[1].value.trim(),
          done: line.children[0].checked,
        })),
      sync: (steps) =>
        steps.forEach((step, i) => {
          list.children[i].dataset.step = step.id;
        }),
    };
  }
  function callWithPicked(name,args,picked,existing=[]) {
    if(!picked.files.length)return call(name,args);
    const identity={expectedUser:board.user,expectedOrigin:new URL(board.url).origin};
    return picked.encoded().then(files=>call(name+'_with_files',{...args,...identity,
      attachments:[...existing.map(({id})=>({id})),...files]}));
  }
  function discussion(id, activity) {
    const comments = activity.filter((c) => c.type === 'comment');
    const edits = new Map();
    function editOwn(c) {
      const editor = mentionField(input('Изменить комментарий', c.text, 32000, true));
      const picked=pickedAttachments('Прикрепить файл к изменённому комментарию',(c.attachments||[]).length);
      picked.acceptDrops(editor);
      const cancel = btn('Отмена', () => { edits.delete(c.id); paint(); });
      const save = btn('Сохранить комментарий', async () => {
        const text=editor.value.trim();
        if(!text&&!c.attachments?.length&&!picked.files.length)throw Error('Введите комментарий.');
        const updated=await locked(panel,()=>callWithPicked('comment_update',{
          taskId:id,id:c.id,revision:c.revision,text,
          attachments:(c.attachments||[]).map(({id})=>({id}))
        },picked,c.attachments));
        Object.assign(c,updated);
        edits.delete(c.id);paint();
      },'primary');
      const panel=group('div','dt-edit-comment',editor,picked.node,row(cancel,save));
      edits.set(c.id,panel);paint();focusField(editor);
    }
    function deleteOwn(c) {
      const {box,body,run}=dialog('Удалить комментарий?');
      body.append(el('p','Текст и вложения будут удалены. Ответы останутся.'),
        row(btn('Отмена',()=>box.close()),btn('Удалить комментарий',()=>run(async()=>{
          const removed=await locked(body,()=>call('comment_delete',{taskId:id,id:c.id,revision:c.revision}));
          Object.assign(c,removed,{deleted:true});
          if(replyTo===c.id)respond(null);
          box.close();paint();
        }),'primary')));
    }
    const list = el('div', null, 'dt-thread'),
      count = el('span', null, 'dt-count');
    const draft = mentionField(input('Комментарий · @участник', '', 32000, true));
    const picked=pickedAttachments('Прикрепить файл к комментарию');
    picked.acceptDrops(draft);
    const reply = el('div', null, 'dt-reply');
    let replyTo = null,
      requestId = crypto.randomUUID();
    function respond(c) {
      replyTo = c?.id ?? null;
      reply.replaceChildren();
      if (c)
        reply.append(
          el('span', 'Ответ для ' + c.author),
          action('Отменить', 'close', () => respond(null), 'dt-quiet'),
        );
      focusField(draft);
      if (c) draft.scrollIntoView({block:'center'});
    }
    function paint() {
      list.replaceChildren();
      const byId = new Map(comments.map((c) => [c.id, c]));
      count.textContent = comments.filter((c) => !c.deleted).length;
      for (const c of comments) {
        if (c.deleted) continue;
        const stamp = new Date(c.createdAt);
        const date = Number.isFinite(+stamp)
          ? stamp.toLocaleString('ru-RU', {
              day: 'numeric',
              month: 'short',
              hour: '2-digit',
              minute: '2-digit',
            })
          : '';
        const head = group(
          'div',
          'dt-author',
          board.users.includes(c.author)
            ? markdownNode('button', {
                type:'button', class:'dt-author-action', 'aria-haspopup':'menu',
                onClick:event => mentionActions(event, c.author),
              }, c.author)
            : el('b', c.author),
          el('time', date + (c.editedAt ? ' · изменён' : '')),
        );
        const content = group('div', 'dt-message', head);
        if (c.replyTo) {
          const parent = byId.get(c.replyTo);
          content.append(
            el(
              'div',
              parent && !parent.deleted
                ? parent.author + ' · ' + (parent.text || 'Вложение').slice(0, 100)
                : 'Комментарий удалён',
              'dt-quote',
            ),
          );
        }
        const own=c.author===board.user&&Number.isSafeInteger(c.revision);
        const actions=row(btn('Ответить',()=>respond(c),'dt-quiet'));
        if(own)actions.append(btn('Изменить',()=>editOwn(c),'dt-quiet'),btn('Удалить',()=>deleteOwn(c),'dt-quiet'));
        if(edits.has(c.id))content.append(edits.get(c.id));
        else content.append(...taskBody(c.text||'',c.attachments,id),actions);
        const entry = group('div', 'dt-comment', avatar(c.author), content);
        entry.dataset.commentId = String(c.id);
        entry.tabIndex = -1;
        list.append(entry);
      }
      if (!list.childElementCount) list.append(el('p', 'Пока нет комментариев.', 'dt-empty'));
    }
    const send = action(
      'Отправить',
      'send',
      async () => {
        const text = draft.value.trim();
        if (!text && !picked.files.length) throw Error('Введите комментарий или прикрепите файл.');
        const c = await locked(draft.parentElement, () =>
          callWithPicked('comment_create', { taskId: id, text, requestId, ...(replyTo ? { replyTo } : {}) },picked),
        );
        if (!comments.some((old) => old.id === c.id)) comments.push(c);
        requestId = crypto.randomUUID();
        draft.value = '';picked.clear();
        if (expanded) resize(false);
        respond(null);
        paint();
      },
      'primary',
    );
    const expand = control('Развернуть редактор', 'expand', () => {
      resize(!expanded);
      focusField(draft);
      draft.scrollIntoView({block:'nearest'});
    }, 'dt-icon');
    draft.id = 'dt-comment-' + crypto.randomUUID();
    expand.setAttribute('aria-controls', draft.id);
    expand.setAttribute('aria-expanded', 'false');
    const composer = group('div','dt-compose-inline',
      group('div','dt-heading', markdownNode('label', {for:draft.id}, 'Комментарий'), expand),
      draft, picked.node, send);
    let expanded = null;
    function resize(open) {
      expanded?.abort();
      expanded = null;
      composer.classList.toggle('dt-expanded', open);
      expand.title = open ? 'Свернуть редактор' : 'Развернуть редактор';
      expand.setAttribute('aria-label', expand.title);
      expand.setAttribute('aria-expanded', String(open));
      expand.replaceChildren(icon(open ? 'shrink' : 'expand'));
      if (!open) return;
      expanded = new AbortController();
      const { signal } = expanded;
      const mounted = new MutationObserver(() => {
        if (!composer.isConnected) resize(false);
      });
      mounted.observe(main, {childList:true, subtree:true});
      signal.addEventListener('abort', () => mounted.disconnect(), {once:true});
      document.addEventListener('pointerdown', e => {
        if (!composer.contains(e.target) && !e.target.closest('.dt-mention-popup')) resize(false);
      }, {capture:true, signal});
      document.addEventListener('keydown', e => {
        if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || document.querySelector('dialog[open]')) return;
        e.preventDefault();
        resize(false);
        focusField(draft);
      }, {signal});
    }
    draft.onkeydown = (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing) {
        e.preventDefault();
        send.click();
      }
    };
    paint();
    return {
      node: group(
        'div',
        'dt-block dt-discussion',
        group('div', 'dt-heading', el('h3', 'Обсуждение'), count),
        list,
        reply,
        composer,
      ),
      dirty: () => !!draft.value.trim() || picked.files.length>0 || edits.size>0,
    };
  }
  // Relationship edits save immediately. Keep the editor, checklist and comment
  // mounted, including when a mutation advances the current task's revision.
  function remember(t) {
    let entry = board.tasks.find((item) => item.id === t.id);
    if (!entry) {
      entry = {};
      board.tasks.push(entry);
    }
    entry.taskAuthor = t.taskAuthor || t.author;
    for (const key of ['id', 'number', 'title', 'projectId', 'status', 'revision', 'parentId', 'dependsOn', 'relatedIds', 'tags', 'watchers'])
      entry[key] = t[key];
  }
  function relations(current, warning) {
    const node = el('div', null, 'dt-relations');
    const parent = el('div', null, 'dt-parent');
    const drafts = new Map();
    const label = (t) => '№' + t.number + ' ' + t.title;
    const open = (t, prefix = '') =>
      btn(prefix + label(t), () => leaveTask(() => read(t.id)), 'dt-jump');
    const ids = (t, key) => t[key] || [];
    const remove = (name, fn) => control(name, 'close', fn, 'dt-icon');
    function item(t, unlink) {
      return group('div', 'dt-relation', open(t), el('span', stages[t.status]?.[0] || t.status, 'dt-count'), unlink);
    }
    async function change(t, patch) {
      const saved = await locked(main.querySelector('.dt-page'), () =>
        call('task_update', { id: t.id, revision: t.revision, ...patch }),
      );
      remember(saved);
      if (saved.id === current().id) Object.assign(current(), saved);
      paint();
    }
    function choose(child, candidates, attach) {
      const title = child ? 'Добавить подзадачу' : 'Добавить связь';
      const { box, body, run } = dialog(title);
      const state = drafts.get(title) || { name: '', requestId: crypto.randomUUID() };
      drafts.set(title, state);
      const draft = mentionField(input(child ? 'Название подзадачи' : 'Название задачи', state.name, 150));
      draft.oninput = () => { state.name = draft.value; };
      const submit = action('Создать и привязать', 'check', () => run(async () => {
        const name = draft.value.trim();
        if (!name) throw Error('Введите название задачи.');
        const t = current();
        const saved = await locked(body, () => call('task_create', {
          title: name, requestId: state.requestId, projectId: t.projectId || null,
          ...(child ? { parentId: t.id } : { relatedIds: [t.id] }),
          status: t.status === 'backlog' ? 'backlog' : 'todo',
        }));
        remember(saved);
        drafts.delete(title);
        box.close();
        paint();
      }), 'primary');
      draft.onkeydown = e => {
        if (e.key === 'Enter' && !e.isComposing) {
          e.preventDefault();
          submit.click();
        }
      };
      const form = group('div', 'dialog-content', field('Название', draft), submit);
      form.hidden = !state.name;
      const create = action('Создать новую', 'plus', () => {
        form.hidden = false;
        focusField(draft);
      });
      body.append(create, form, candidates.length
        ? picker('Существующая задача', 'Привязать', candidates, x => run(async () => {
            await attach(x);
            box.close();
          }), false)
        : el('p', 'Нет подходящих задач для привязки.'));
      box.onclick = e => {
        const r = box.getBoundingClientRect();
        if (e.target === box && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) box.close();
      };
    }
    const pending = new Map();
    function picker(name, submit, options, apply, retain = true) {
      const menu = select(name, [['', 'Выберите задачу'], ...options.map((t) => [t.id, label(t)])], retain && pending.get(name) || '', { searchable: true });
      const button = btn(submit, () => apply(options.find((t) => t.id === menu.value)));
      menu.disabled = !options.length;
      menu.onchange = () => {
        if (retain) pending.set(name, menu.value);
        button.disabled = !menu.value;
      };
      menu.onchange();
      return group('div', 'dt-choose', field(name, menu), button);
    }
    function paint() {
      const t = current(), all = board.tasks;
      const byId = new Map(all.map((x) => [x.id, x]));
      const ancestors = new Set();
      for (let x = t; x && !ancestors.has(x.id); x = byId.get(x.parentId)) ancestors.add(x.id);
      const up = byId.get(t.parentId);
      parent.hidden = !up;
      parent.replaceChildren();
      if (up) parent.append(open(up, 'Родительская задача · '),
        remove('Отвязать от родительской задачи', () => change(t, { parentId: null })));
      const children = all.filter((x) => x.parentId === t.id).sort((a, b) => a.number - b.number);
      const done = children.filter((x) => x.status === 'done').length;
      const progress = el('progress');
      progress.setAttribute('aria-label', 'Выполнение подзадач');
      progress.max = children.length || 1;
      progress.value = done;
      progress.hidden = !children.length;
      const candidates = all.filter((x) =>
        !x.parentId && !ancestors.has(x.id) && (x.projectId || null) === (t.projectId || null));
      const childBox = group('section', 'dt-block dt-children',
        group('div', 'dt-heading', el('h3', 'Подзадачи'), el('span', done + ' из ' + children.length, 'dt-count')),
        progress,
        ...children.map((x) => item(x, remove('Отвязать №' + x.number, () => change(x, { parentId: null })))),
        action('Добавить подзадачу', 'plus', () => choose(true, candidates, x => change(x, { parentId: t.id }))),
      );


      const depends = ids(t, 'dependsOn'), related = ids(t, 'relatedIds');
      const blockers = all.filter((x) => depends.includes(x.id));
      const blocked = all.filter((x) => ids(x, 'dependsOn').includes(t.id));
      const peers = all.filter((x) => related.includes(x.id) || ids(x, 'relatedIds').includes(t.id));
      const unfinished = blockers.filter((x) => x.status !== 'done');
      warning.hidden = !unfinished.length;
      warning.textContent = unfinished.length
        ? 'Остались незавершённые зависимости (' + unfinished.length + '). Этап всё равно можно изменить.'
        : '';
      function edge(x, owner, key) {
        const target = owner.id === t.id ? x.id : t.id;
        const name = key === 'dependsOn' ? 'Убрать зависимость №' : 'Убрать связь №';
        return item(x, remove(name + x.number, () =>
          change(owner, { [key]: ids(owner, key).filter((id) => id !== target) })));
      }
      // Exclude transitive cycles in both directions, even across projects.
      const reverse = new Map();
      for (const x of all) for (const id of ids(x, 'dependsOn')) {
        if (!reverse.has(id)) reverse.set(id, []);
        reverse.get(id).push(x.id);
      }
      function reachable(next) {
        const seen = new Set([t.id]);
        for (const id of seen) for (const neighbor of next(id)) seen.add(neighbor);
        return seen;
      }
      const upstream = reachable((id) => byId.has(id) ? ids(byId.get(id), 'dependsOn') : []);
      const downstream = reachable((id) => reverse.get(id) || []);
      const links = group('section', 'dt-block dt-links', el('h3', 'Связи задач'),
        picker('Зависит от', 'Добавить зависимость',
          all.filter((x) => !downstream.has(x.id) && !depends.includes(x.id)),
          (x) => change(t, { dependsOn: [...depends, x.id] })),
        ...blockers.map((x) => edge(x, t, 'dependsOn')),
        picker('От этой задачи зависят', 'Добавить зависимую задачу',
          all.filter((x) => !upstream.has(x.id) && !blocked.includes(x)),
          (x) => change(x, { dependsOn: [...ids(x, 'dependsOn'), t.id] })),
        ...blocked.map((x) => edge(x, x, 'dependsOn')),
        el('h3', 'Связанные задачи'),
        action('Добавить связь', 'plus', () => choose(false, all.filter(x => x.id !== t.id && !peers.includes(x)),
          x => change(t, { relatedIds: [...related, x.id] }))),
        ...peers.map((x) => edge(x, related.includes(x.id) ? t : x, 'relatedIds')),
      );
      node.replaceChildren(childBox, links);
    }
    paint();
    return { node, parent, paint, dirty: () => [...drafts.values()].some(d => d.name.trim()) };
  }
  function history(id) {
    const list = el('div', null, 'dialog-content');
    const section = group('details', 'dt-block dt-history', el('summary', 'История описания'), list);
    let request = 0;
    section.ontoggle = async () => {
      const seq = ++request;
      if (!section.open) return;
      list.replaceChildren('Загружаем историю…');
      try {
        const { activity } = await call('task_get', { id });
        if (seq !== request) return;
        const changes = activity.filter(event => event.hasDescriptionChange).reverse();
        list.replaceChildren(...changes.map(event => {
          const label = event.author + ' · ' + new Date(event.createdAt).toLocaleString('ru-RU');
          const body = el('div', null, 'dialog-content');
          const entry = group('details', '', el('summary', label), body);
          let loading = false;
          entry.ontoggle = async () => {
            if (!entry.open || loading) return;
            loading = true;
            body.replaceChildren('Загружаем изменения…');
            try {
              const { before, after } = await call('task_description_change', { taskId: id, activityId: event.id });
              const diff = el('div', null, 'dt-source');
              for (const { kind, text } of descriptionDiff(before, after))
                diff.append(kind === 'same' ? text : el(kind, text));
              const version = (name, text) => group('details', '', el('summary', name),
                el('div', text || 'Описание пустое', 'dt-source'));
              body.replaceChildren(group('div', 'row', el('del', 'Удалено'), el('ins', 'Добавлено')),
                diff, version('Было', before), version('Стало', after));
            } catch (e) {
              loading = false;
              body.replaceChildren(e.message);
            }
          };
          return entry;
        }));
        if (!changes.length) list.append('Сохранённых версий пока нет.');
      } catch (e) {
        if (seq === request) list.replaceChildren(e.message);
      }
    };
    return section;
  }
  function render(task, activity = [], commentId, initialStage) {
    if (task) remember(task);
    const dependencyWarning = el('p', '', 'dt-dependency-warning');
    dependencyWarning.hidden = true;
    const links = task ? relations(() => task, dependencyWarning) : null;
    detail = task?.id || null;
    const requestId = crypto.randomUUID();
    const title = mentionField(input('Название задачи', task?.title, 150));
    const desc = mentionField(input('Описание · Markdown', task?.description, 32000, true));
    const project = select(
      'Проект',
      [['', 'Без проекта'], ...projects()],
      task ? task.projectId || '' : filter==='@none'?'':filter || '',
      {searchable:true},
    );
    const authorName = task ? task.taskAuthor || task.author || '' : board.user;
    const authors = board.users.map(name => [name, name]);
    if (!board.users.includes(authorName)) authors.unshift([authorName, authorName || 'Не указан']);
    const author = select('Автор', authors, authorName, { searchable:true });
    const status = select(
      'Этап',
      Object.entries(stages).map(([id, v]) => [id, v[0]]),
      task?.status || initialStage || (scope === 'backlog' ? 'backlog' : 'todo'),
    );
    const priority = select('Приоритет', priorities, task?.priority || 'normal');
    const date = el('input');
    date.type = 'date';
    date.value = task?.dueDate || '';
    date.setAttribute('aria-label', 'Срок');
    const members = people(task?.assignees || []),
      watchers = people(task?.watchers || [], 'Наблюдатель · '),
      tags = tagEditor(task ? task.tags || [] : activeTags.slice(0,32)),
      checks = checklist(task?.checklist || []);
    const inherited = el('p', '', 'dt-empty');
    function projectWatchers() {
      const names = board.projects.find((p) => p.id === project.value)?.watchers || [];
      inherited.hidden = !names.length;
      inherited.textContent = 'За всеми задачами проекта наблюдают ' + names.join(', ') + '.';
    }
    project.onchange = projectWatchers;
    projectWatchers();
    const thread = task ? discussion(task.id, activity) : null;
    const versions = task ? history(task.id) : null;
    const view = el('div', null, 'dt-summary');
    const picked=pickedAttachments('Прикрепить файл к задаче',task?.attachments?.length || 0);
    picked.acceptDrops(desc);
    const editor = group('div', 'dt-editor', field('Описание · Markdown', desc),picked.node);
    const heading = el('h2');
    const rename = action('Сохранить название', 'check', async () => {
      const value = title.value.trim();
      if (!value) throw Error('Введите название задачи.');
      if (value !== task.title) {
        task = await locked(titleEditor, () => call('task_update', {
          id: task.id, revision: task.revision, title: value,
        }));
        remember(task);
      }
      baseline.title = task.title;
      closeTitle();
      note.textContent = 'Название сохранено';
    });
    const cancel = btn('Отмена', () => closeTitle());
    const titleEditor = group('div', 'dt-editor', field('Название', title));
    if (task) titleEditor.append(group('div', 'dt-footer', cancel, rename));
    function closeTitle() {
      title.value = task.title;
      titleEditor.hidden = true;
      heading.hidden = false;
      heading.setAttribute('aria-label', task.title);
      const ranges = mentionRanges(task.title, board.users);
      if (ranges.length) {
        // Keep the title's edit button separate from the interactive logins.
        heading.replaceChildren();
        let cursor = 0;
        for (const { start, end, name } of ranges) {
          heading.append(task.title.slice(cursor, start), markdownNode('button', {
            type: 'button', class: 'md-mention', 'aria-haspopup': 'menu', onClick: e => mentionActions(e, name),
          }, '@' + name));
          cursor = end;
        }
        titleButton.replaceChildren(icon('edit'));
        heading.append(task.title.slice(cursor), ' ', titleButton);
      } else {
        heading.replaceChildren(titleButton);
        titleButton.replaceChildren(el('span', task.title), icon('edit'));
      }
      focusField(titleButton);
    }
    const titleButton = btn('', () => {
      heading.hidden = true;
      titleEditor.hidden = false;
      focusField(title);
      title.select();
    }, 'dt-title-edit');
    titleButton.setAttribute('aria-label', 'Изменить название');
    title.onkeydown = (e) => {
      if (!task || e.isComposing) return;
      if (e.key === 'Enter' || e.key === 'Escape') {
        e.preventDefault();
        (e.key === 'Enter' ? rename : cancel).click();
      }
    };
    heading.hidden = !task;
    if (task) closeTitle();
    function edit(active) {
      view.hidden = active;
      editor.hidden = !active;
      if (active) focusField(desc);
    }
    function summary() {
      if (!task) return;
      view.replaceChildren(
        ...taskBody(task.description || '', task.attachments, task.id),
        action('Изменить текст', 'edit', () => edit(true), 'dt-quiet'),
      );
    }
    summary();
    edit(!task);
    function values() {
      const selected = Array.from(members.querySelectorAll(':checked'), (n) => n.value);
      const previous = task?.assignees || [];
      return {
        title: title.value.trim(),
        description: desc.value.trim(),
        projectId: project.value || null,
        taskAuthor: author.value,
        status: status.value,
        priority: priority.value,
        dueDate: date.value,
        assignees: [
          ...previous.filter((n) => selected.includes(n)),
          ...selected.filter((n) => !previous.includes(n)),
        ],
        watchers: Array.from(watchers.querySelectorAll(':checked'), (n) => n.value),
        tags: tags.values(),
        checklist: checks.values(),
      };
    }
    let baseline = values();
    dirty = () => JSON.stringify(values()) !== JSON.stringify(baseline) || !!thread?.dirty() || !!links?.dirty() || picked.files.length>0;
    const note = el('span', null, 'dt-feedback');
    note.setAttribute('role', 'status');
    const save = action(
      task ? 'Сохранить' : 'Создать задачу',
      task ? 'check' : 'plus',
      async () => {
        const fields = values();
        note.textContent = '';
        tags.validate(fields.tags);
        if (!fields.title) throw Error('Введите название задачи.');
        if (date.validity.badInput) throw Error('Проверьте срок задачи.');
        if (fields.checklist.some((s) => !s.text))
          throw Error('Заполните или уберите пустые пункты чек-листа.');
        if (!task) {
          const created = await locked(grid, () => callWithPicked('task_create', { ...fields, requestId },picked));
          followStage(created.status);
          render(created);
          return;
        }
        const patch = Object.fromEntries(
          Object.entries(fields).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(baseline[k])),
        );
        if (Object.keys(patch).length || picked.files.length) {
          task = await locked(grid, () =>
            callWithPicked('task_update', { id: task.id, revision: task.revision, ...patch },picked,task.attachments),
          );
          picked.clear();
          followStage(task.status);
          remember(task);
          links.paint();
          if ('description' in patch && versions.open) versions.ontoggle();
          checks.sync(task.checklist);
          title.value = task.title;
          desc.value = task.description || '';
          tags.sync(task.tags || []);
          baseline = values();
        }
        if (!titleEditor.hidden) closeTitle();
        summary();
        edit(false);
        note.textContent = 'Сохранено';
      },
      'primary',
    );
    const warning = el('div', null, 'dt-warning');
    warning.hidden = true;
    warning.setAttribute('role', 'alert');
    const back = action(currentPage==='overview'?'Главная':'Доска', 'back', () => leaveTask(reload), 'dt-quiet');
    const top = group(
      'div',
      'dt-top',
      back,
      el('span', task ? 'Задача №' + task.number : 'Новая задача', 'dt-id'),
    );
    const intro = group('div', 'dt-block dt-intro', heading, titleEditor, view, editor);
    const settings = group(
      'div',
      'dt-block dt-settings',
      field('Проект', project),
      field('Автор', author),
      group('div', 'dt-field', field('Этап', status), dependencyWarning),
      field('Приоритет', priority),
      field('Срок', date),
      field('Исполнители', members),
      group('div', 'dt-field', field('Наблюдатели', watchers), inherited),
      field('Теги', tags.node),
    );
    const grid = group(
      'div',
      'dt-grid',
      intro,
      settings,
      checks.node,
      group('div', 'dt-footer dt-save', note, save),
    );
    grid.addEventListener('click', (e) => {
      if (e.target.closest('.dt-checks button')) note.textContent = '';
    });
    grid.addEventListener('input', () => {
      note.textContent = '';
    });
    grid.addEventListener('change', () => {
      note.textContent = '';
    });
    const page = group('div', 'dt-page', warning, top, grid);
    if(task)page.recover=async(snapshot,stillHere)=>{
      const editing=()=>page.contains(document.activeElement)&&document.activeElement.matches('input,textarea,select,[contenteditable=true]');
      const canRender=()=>stillHere() && page.isConnected && !dirty() && !editing() && !busy;
      if(!canRender())return;
      const fresh=await call('task_get',{id:task.id});
      if(canRender()) {
        const y=scrollY, focused=page.contains(document.activeElement)?document.activeElement:null;
        const label=focused?.getAttribute('aria-label')||focused?.textContent;
        board=snapshot;refreshBadge(snapshot.unreadCount);render(fresh.task,fresh.activity);
        if(label && focused?.tagName==='BUTTON') {
          const equivalent=[...main.querySelectorAll('button')].filter(b=>(b.getAttribute('aria-label')||b.textContent)===label);
          if(equivalent.length===1)equivalent[0].focus({preventScroll:true});
        }
        window.scrollTo(0,y);
      }
    };
    if (links) {
      top.after(links.parent);
      page.append(links.node);
    }
    if (thread) page.append(thread.node, versions);
    main.replaceChildren(page);
    if(!task)focusField(title);
    window.scrollTo(0, 0);
    if (commentId != null) {
      const target = [...page.querySelectorAll('[data-comment-id]')]
        .find((item) => item.dataset.commentId === String(commentId));
      if (target) {
        target.classList.add('dt-highlight');
        setTimeout(() => target.classList.remove('dt-highlight'), 4500);
        target.scrollIntoView({ block: 'center' });
        focusField(target);
      } else {
        note.textContent = 'Комментарий больше недоступен.';
        note.scrollIntoView({ block: 'center' });
      }
    }
  }
  return {
    create: stage => render(null,[],null,stage),
    read: async (id, commentId) => {
      const [{ task, activity }, snapshot] = await Promise.all([call('task_get', { id }), call('workspace',{view:'tracker'})]);
      board = snapshot;
      refreshBadge(board.unreadCount);
      render(task, activity, commentId);
    },
    leaveTask, richText,
  };
})();
