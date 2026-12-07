// Task views live entirely inside the MCP frame. Keep the editor and discussion
// mounted independently so a comment cannot replace unsaved task edits.
const { create, read, leaveTask } = (() => {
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
  function people(selected) {
    const list = el('div', null, 'dt-people');
    for (const name of board.users) {
      const box = el('input');
      box.type = 'checkbox';
      box.value = name;
      box.checked = selected.includes(name);
      box.setAttribute('aria-label', name);
      const face = avatar(name);
      face.setAttribute('aria-hidden', 'true');
      list.append(group('label', 'dt-person', box, face, el('span', name), icon('check')));
    }
    return list;
  }
  function richText(text) {
    return renderMarkdown(
      {
        members: board.users,
        h(tag, attrs, ...children) {
          const node = el(tag);
          for (const [key, value] of Object.entries(attrs)) if (value != null) node.setAttribute(key, value);
          node.append(...children.flat(Infinity));
          if (tag === 'a')
            node.onclick = (e) => {
              e.preventDefault();
              act(() => rpc('ui/open-link', { url: node.href }));
            };
          return node;
        },
      },
      text,
    );
  }
  function files(items, id) {
    const box = el('div', null, 'dt-files');
    if (items?.length)
      for (const item of items) {
        const link = action(item.name, 'external', () =>
          rpc('ui/open-link', { url: board.url + '?task=' + encodeURIComponent(id) + '&view=full' }),
        );
        link.title = 'Открыть вложения в хабе';
        box.append(link);
      }
    return box;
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
  function discussion(id, activity) {
    const comments = activity.filter((c) => c.type === 'comment');
    const list = el('div', null, 'dt-thread'),
      count = el('span', null, 'dt-count');
    const draft = input('Комментарий · @участник', '', 32000, true);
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
          el('b', c.author),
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
        content.append(
          richText(c.text || ''),
          files(c.attachments, id),
          btn('Ответить', () => respond(c), 'dt-quiet'),
        );
        list.append(group('div', 'dt-comment', avatar(c.author), content));
      }
      if (!list.childElementCount) list.append(el('p', 'Пока нет комментариев.', 'dt-empty'));
    }
    const send = action(
      'Отправить',
      'send',
      async () => {
        const text = draft.value.trim();
        if (!text) throw Error('Введите комментарий.');
        const c = await locked(draft.parentElement, () =>
          call('comment_create', { taskId: id, text, requestId, ...(replyTo ? { replyTo } : {}) }),
        );
        if (!comments.some((old) => old.id === c.id)) comments.push(c);
        requestId = crypto.randomUUID();
        draft.value = '';
        respond(null);
        paint();
      },
      'primary',
    );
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
        draft,
        group('div', 'dt-footer', send),
      ),
      dirty: () => !!draft.value.trim(),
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
    for (const key of ['id', 'number', 'title', 'projectId', 'status', 'revision', 'parentId', 'dependsOn', 'relatedIds'])
      entry[key] = t[key];
  }
  function relations(current, warning) {
    const node = el('div', null, 'dt-relations');
    const parent = el('div', null, 'dt-parent');
    const draft = input('Название подзадачи', '', 150);
    let requestId = crypto.randomUUID();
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
    const add = action('Создать подзадачу', 'plus', async () => {
      const title = draft.value.trim();
      if (!title) throw Error('Введите название подзадачи.');
      const t = current();
      const saved = await locked(node, () =>
        call('task_create', {
          title, requestId, parentId: t.id, projectId: t.projectId || null,
          status: t.status === 'backlog' ? 'backlog' : 'todo',
        }),
      );
      remember(saved);
      requestId = crypto.randomUUID();
      draft.value = '';
      paint();
      focusField(draft);
    });
    draft.onkeydown = (e) => {
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        add.click();
      }
    };
    function picker(name, submit, options, apply) {
      const menu = select(name, [['', 'Выберите задачу'], ...options.map((t) => [t.id, label(t)])], '');
      const button = btn(submit, () => apply(options.find((t) => t.id === menu.value)));
      menu.disabled = !options.length;
      button.disabled = true;
      menu.onchange = () => { button.disabled = !menu.value; };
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
        group('div', 'dt-choose', field('Новая подзадача', draft), add),
      );
      if (candidates.length) childBox.append(picker('Связать с задачей', 'Привязать', candidates,
        (x) => change(x, { parentId: t.id })));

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
        picker('Связанные задачи', 'Связать', all.filter((x) => x.id !== t.id && !peers.includes(x)),
          (x) => change(t, { relatedIds: [...related, x.id] })),
        ...peers.map((x) => edge(x, related.includes(x.id) ? t : x, 'relatedIds')),
      );
      node.replaceChildren(childBox, links);
    }
    paint();
    return { node, parent, paint, dirty: () => !!draft.value.trim() };
  }
  function render(task, activity = []) {
    if (task) remember(task);
    const dependencyWarning = el('p', '', 'dt-dependency-warning');
    dependencyWarning.hidden = true;
    const links = task ? relations(() => task, dependencyWarning) : null;
    detail = task?.id || null;
    const requestId = crypto.randomUUID();
    const title = input('Название задачи', task?.title, 150);
    const desc = input('Описание · Markdown', task?.description, 32000, true);
    const project = select(
      'Проект',
      [['', 'Без проекта'], ...projects()],
      task ? task.projectId || '' : filter || '',
    );
    const status = select(
      'Этап',
      Object.entries(stages).map(([id, v]) => [id, v[0]]),
      task?.status || (scope === 'backlog' ? 'backlog' : 'todo'),
    );
    const priority = select('Приоритет', priorities, task?.priority || 'normal');
    const date = el('input');
    date.type = 'date';
    date.value = task?.dueDate || '';
    date.setAttribute('aria-label', 'Срок');
    const members = people(task?.assignees || []),
      checks = checklist(task?.checklist || []);
    const thread = task ? discussion(task.id, activity) : null;
    const view = el('div', null, 'dt-summary');
    const editor = group('div', 'dt-editor', field('Название', title), field('Описание · Markdown', desc));
    function edit(active) {
      view.hidden = active;
      editor.hidden = !active;
      if (active) focusField(title);
    }
    function summary() {
      if (!task) return;
      view.replaceChildren(
        el('h2', task.title),
        richText(task.description || ''),
        files(task.attachments, task.id),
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
        status: status.value,
        priority: priority.value,
        dueDate: date.value,
        assignees: [
          ...previous.filter((n) => selected.includes(n)),
          ...selected.filter((n) => !previous.includes(n)),
        ],
        checklist: checks.values(),
      };
    }
    let baseline = values();
    dirty = () => JSON.stringify(values()) !== JSON.stringify(baseline) || !!thread?.dirty() || !!links?.dirty();
    const note = el('span', null, 'dt-feedback');
    note.setAttribute('role', 'status');
    const save = action(
      task ? 'Сохранить' : 'Создать задачу',
      task ? 'check' : 'plus',
      async () => {
        const fields = values();
        note.textContent = '';
        if (!fields.title) throw Error('Введите название задачи.');
        if (date.validity.badInput) throw Error('Проверьте срок задачи.');
        if (fields.checklist.some((s) => !s.text))
          throw Error('Заполните или уберите пустые пункты чек-листа.');
        if (!task) {
          const created = await locked(grid, () => call('task_create', { ...fields, requestId }));
          followStage(created.status);
          render(created);
          return;
        }
        const patch = Object.fromEntries(
          Object.entries(fields).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(baseline[k])),
        );
        if (Object.keys(patch).length) {
          task = await locked(grid, () =>
            call('task_update', { id: task.id, revision: task.revision, ...patch }),
          );
          followStage(task.status);
          remember(task);
          links.paint();
          checks.sync(task.checklist);
          title.value = task.title;
          desc.value = task.description || '';
          baseline = values();
        }
        summary();
        edit(false);
        note.textContent = 'Сохранено';
      },
      'primary',
    );
    const warning = el('div', null, 'dt-warning');
    warning.hidden = true;
    warning.setAttribute('role', 'alert');
    const back = action('Доска', 'back', () => leaveTask(reload), 'dt-quiet');
    const top = group(
      'div',
      'dt-top',
      back,
      el('span', task ? 'Задача №' + task.number : 'Новая задача', 'dt-id'),
    );
    const intro = group('div', 'dt-block dt-intro', view, editor);
    const settings = group(
      'div',
      'dt-block dt-settings',
      field('Проект', project),
      group('div', 'dt-field', field('Этап', status), dependencyWarning),
      field('Приоритет', priority),
      field('Срок', date),
      field('Исполнители', members),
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
    if (links) {
      top.after(links.parent);
      page.append(links.node);
    }
    if (thread) page.append(thread.node);
    main.replaceChildren(page);
    if(!task)focusField(title);
    window.scrollTo(0, 0);
  }
  return {
    create: () => render(null),
    read: async (id) => {
      const [{ task, activity }, snapshot] = await Promise.all([call('task_get', { id }), call('workspace')]);
      board = snapshot;
      render(task, activity);
    },
    leaveTask,
  };
})();
