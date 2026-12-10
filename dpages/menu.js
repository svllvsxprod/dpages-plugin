// Standalone listbox for the embedded workspace. Only an open list owns document listeners.
const select = (() => {
  let serial = 0, dismiss;
  const node = (tag, cls, text) => {
    const n = document.createElement(tag);
    n.className = 'dp-menu-' + cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const icon = path => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS(svg.namespaceURI, 'path');
    p.setAttribute('d', path);
    svg.append(p);
    return svg;
  };
  const fold = value => String(value).toLocaleLowerCase('ru').replaceAll('ё','е');
  return function select(label, items, initial, { searchable = false } = {}) {
    const trigger = node('button', 'trigger');
    const caption = node('span', 'caption');
    const id = 'dp-list-' + (++serial);
    let selected, current;
    trigger.type = 'button';
    trigger.setAttribute('aria-haspopup', 'listbox');
    trigger.setAttribute('aria-expanded', 'false');
    trigger.append(caption, icon('m6 9 6 6 6-6'));
    Object.defineProperty(trigger, 'value', {
      get: () => selected,
      set: value => {
        const [key, title] = items.find(([key]) => key === value) || items[0] || ['', 'Нет вариантов'];
        selected = key;
        caption.textContent = title;
        trigger.title = title;
        trigger.setAttribute('aria-label', label + ', ' + title);
        if (current) current.sync();
      }
    });
    trigger.value = initial;
    trigger.disabled = !items.length;
    trigger.addEventListener('click', () => current ? current.close(true) : open());
    trigger.addEventListener('keydown', e => {
      if (['ArrowDown','ArrowUp','Home','End'].includes(e.key)) {
        e.preventDefault();
        open(e.key);
      } else if (e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        open(null, e.key);
      }
    });

    function open(key, typed = '') {
      if (current) return;
      dismiss?.();
      const controller = new AbortController();
      const listen = (target, name, fn, opts = {}) =>
        target.addEventListener(name, fn, {...opts, signal:controller.signal});
      const panel = node('div','panel');
      const list = node('div','list');
      list.id = id;
      list.setAttribute('role','listbox');
      list.setAttribute('aria-label',label);
      list.tabIndex = -1;
      let search, active = -1, prefix = '', lastKey = 0;
      if (searchable || items.length >= 7) {
        const wrap = node('div','search');
        search = node('input','input');
        search.type = 'search';
        search.placeholder = 'Поиск по списку';
        search.autocomplete = 'off';
        search.setAttribute('aria-label','Поиск · ' + label);
        search.setAttribute('role','combobox');
        search.setAttribute('aria-autocomplete','list');
        search.setAttribute('aria-expanded','true');
        search.setAttribute('aria-controls',id);
        search.value = typed;
        wrap.append(icon('M18 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 5 5'),search);
        panel.append(wrap);
      }
      const focus = search || list;
      const empty = node('div','empty','Ничего не найдено');
      empty.setAttribute('role','status');
      panel.append(list,empty);
      const options = items.map(([value,title], i) => {
        const option = node('div','option');
        option.id = id + '-' + i;
        option.setAttribute('role','option');
        option.append(node('span','label',title),icon('m5 12 4 4L19 6'));
        option.addEventListener('click',()=>choose(i));
        // Keep keyboard focus on the input/list while selecting or scrolling.
        option.addEventListener('mousedown',e=>e.preventDefault());
        list.append(option);
        return {option,value,name:fold(title)};
      });
      (trigger.closest('dialog[open]') || document.body).append(panel);
      trigger.setAttribute('aria-expanded','true');
      trigger.setAttribute('aria-controls',id);
      const observer = new MutationObserver(()=>{
        if (!trigger.isConnected || trigger.disabled || trigger.closest('[inert]')) close();
      });
      observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['inert','disabled']});
      function close(restore=false) {
        if (!current) return;
        current = dismiss = null;
        observer.disconnect();
        controller.abort();
        panel.remove();
        trigger.setAttribute('aria-expanded','false');
        trigger.removeAttribute('aria-controls');
        if (restore && trigger.isConnected) trigger.focus({preventScroll:true});
      }
      function choose(index) {
        if (!options[index] || options[index].option.hidden) return;
        const next = options[index].value;
        close(true);
        if (next === selected) return;
        trigger.value = next;
        trigger.dispatchEvent(new Event('change',{bubbles:true}));
      }
      function place() {
        const v = window.visualViewport, pad = 8, gap = 6;
        const left = (v?.offsetLeft || 0) + pad, top = (v?.offsetTop || 0) + pad;
        const right = left + (v?.width || document.documentElement.clientWidth) - 2*pad;
        const bottom = top + (v?.height || window.innerHeight) - 2*pad;
        const r = trigger.getBoundingClientRect();
        if (!trigger.getClientRects().length || r.bottom < 0 || r.top > window.innerHeight) return close();
        const width = Math.min(Math.max(r.width,220),right-left);
        panel.style.width = width+'px';
        panel.style.left = Math.max(left,Math.min(r.left,right-width))+'px';
        const above = r.top-gap-top, below = bottom-r.bottom-gap;
        const wanted = Math.min(330,list.scrollHeight+(search?.parentElement.offsetHeight||0)+
          (empty.hidden ? 0 : empty.offsetHeight)+14);
        const up = below < wanted && above > below;
        // In a short inline frame, overlap the trigger to keep options reachable.
        const overlay = Math.max(above,below) < Math.min(wanted,search ? 164 : 100);
        const limit = Math.min(330,bottom-top,overlay ? Infinity : up ? above : below);
        panel.style.maxHeight = Math.max(0,limit)+'px';
        const height = panel.offsetHeight;
        panel.style.top = Math.max(top,Math.min(up ? r.top-gap-height : r.bottom+gap,bottom-height))+'px';
      }
      const visible = () => options.map((_,i)=>i).filter(i=>!options[i].option.hidden);
      function highlight(index) {
        options[active]?.option.classList.remove('is-active');
        active = index;
        const option = options[index]?.option;
        if (!option) return focus.removeAttribute('aria-activedescendant');
        option.classList.add('is-active');
        focus.setAttribute('aria-activedescendant',option.id);
        const r = option.getBoundingClientRect(), viewport = list.getBoundingClientRect();
        if (r.top < viewport.top) list.scrollTop += r.top-viewport.top;
        else if (r.bottom > viewport.bottom) list.scrollTop += r.bottom-viewport.bottom;
      }
      function sync() {
        const term = fold(search?.value || '').trim().replace(/^#(?=\d)/, '№');
        for (const {option,value,name} of options) {
          option.hidden = !name.includes(term);
          option.setAttribute('aria-selected',String(value===selected));
        }
        const rows = visible();
        empty.hidden = !!rows.length;
        list.hidden = !rows.length;
        place();
        highlight(rows.find(i=>options[i].value===selected) ?? rows[0] ?? -1);
      }
      function find(char) {
        const now = Date.now();
        prefix = (now-lastKey<700 ? prefix : '') + fold(char);
        lastKey = now;
        const i = options.findIndex(o=>o.name.startsWith(prefix));
        if (i>=0) highlight(i);
      }
      current = {close,sync};
      dismiss = close;
      sync();
      if (key==='Home') highlight(0);
      if (key==='End') highlight(items.length-1);
      if (typed && !search) find(typed);
      focus.focus({preventScroll:true});
      if (search) listen(search,'input',sync);
      listen(panel,'keydown',e=>{
        if (e.isComposing) return;
        const rows = visible(), pos = rows.indexOf(active);
        if (e.key==='Tab') return close(true);
        if (e.key==='Escape') close(true);
        else if (e.key==='Enter' || (!search && e.key===' ')) choose(active);
        else if (e.key==='ArrowDown') highlight(rows[(pos+1)%rows.length] ?? -1);
        else if (e.key==='ArrowUp') highlight(rows[(pos+rows.length-1)%rows.length] ?? -1);
        else if (e.key==='Home' && (!search || e.ctrlKey)) highlight(rows[0] ?? -1);
        else if (e.key==='End' && (!search || e.ctrlKey)) highlight(rows.at(-1) ?? -1);
        else if (!search && e.key.length===1 && !e.metaKey && !e.altKey && !e.ctrlKey) find(e.key);
        else return;
        e.preventDefault();
        e.stopPropagation();
      });
      const outside=e=>{if(!panel.contains(e.target)&&!trigger.contains(e.target))close()};
      listen(document,'pointerdown',outside,{capture:true});
      listen(document,'focusin',outside);
      listen(window,'resize',place);
      listen(document,'scroll',e=>{if(!panel.contains(e.target))place()},{capture:true,passive:true});
      if (window.visualViewport) {
        listen(window.visualViewport,'resize',place);
        listen(window.visualViewport,'scroll',place);
      }
    }
    return trigger;
  };
})();
