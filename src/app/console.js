const MAX = 500;

export class Console {
  constructor({ list, count, onJump }) {
    this.list = list; this.countEl = count; this.onJump = onJump;
    this.last = null; this.clear();
  }

  clear() { this.list.replaceChildren(); this.last = null; this.updateCount(); }

  /** Entries of a failed edit are marked, so they can be replaced by the next attempt. */
  dropPending() {
    for (const el of this.list.querySelectorAll('.pending')) el.remove();
    this.last = null;
    this.updateCount();
  }

  add(entries, { pending = false } = {}) {
    const box = this.list, atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 24;
    for (const e of entries.slice(-MAX)) {
      const last = this.last;
      if (last && last.el.isConnected && last.level === e.level && last.text === e.text && last.line === e.line && last.pending === pending) {
        last.count += e.count ?? 1;
        last.badge.textContent = last.count > 999 ? '999+' : last.count;
        last.badge.hidden = false;
        continue;
      }
      const el = document.createElement('div');
      el.className = `entry ${e.level}${pending ? ' pending' : ''}`;
      const badge = document.createElement('span');
      badge.className = 'badge';
      const n = e.count ?? 1;
      badge.textContent = n > 999 ? '999+' : n;
      badge.hidden = n < 2;
      const text = document.createElement('span');
      text.className = 'text';
      text.textContent = e.text;
      el.append(badge, text);
      if (e.action) {
        const act = document.createElement('button');
        act.className = 'jump';
        act.textContent = e.action.label;
        act.onclick = e.action.run;
        el.append(act);
      }
      if (e.line) {
        const jump = document.createElement('button');
        jump.className = 'jump';
        jump.textContent = `line ${e.line}`;
        jump.onclick = () => this.onJump(e.line, e.column);
        el.append(jump);
      }
      box.append(el);
      this.last = { ...e, el, badge, pending, count: n };
    }
    while (box.childElementCount > MAX) box.firstElementChild.remove();
    if (atEnd) box.scrollTop = box.scrollHeight;
    this.updateCount();
  }

  updateCount() {
    const errors = this.list.querySelectorAll('.error').length, n = this.list.childElementCount;
    this.countEl.textContent = n ? (n >= MAX ? `${MAX}+` : n) : '';
    this.countEl.classList.toggle('has-errors', errors > 0);
  }
}
