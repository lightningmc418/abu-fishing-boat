
export function sections(win: HTMLElement, names: string[]) {
  const nav = document.createElement('nav');
  nav.className = 'harbor-tabs';
  const panels = win.querySelectorAll<HTMLElement>('[data-section]');
  const select = (idx: number) => {
    panels.forEach((panel,i) => {
      panel.hidden = idx !== i;
      nav.children[i].setAttribute('aria-pressed',String(i === idx));
    });
    win.querySelector('.window-body')!.scrollTop = 0;
  };
  names.forEach((label,i) => {
    const button = document.createElement('button');
    button.textContent = label;
    button.onclick = () => select(i);
    nav.append(button);
  });
  win.querySelector('.title-bar')!.after(nav);
  select(0);
  return () => select(0);
}

const pending: string[] = [];
export function announceAchievement(name: string) {
  pending.push(name);
  if (pending.length > 1) return;
  const toast = document.createElement('aside');
  toast.id = 'award';
  toast.setAttribute('role','status');
  toast.innerHTML = '<i>★</i><div>成就解锁<strong></strong></div>';
  const next = () => {
    toast.querySelector('strong')!.textContent = pending[0];
    document.body.append(toast);
    setTimeout(() => {
      toast.remove();
      pending.shift();
      if (pending.length) next();
    }, 3100);
  };
  next();
}

export function confirmSale(message: string): Promise<boolean> {
  const dialog = document.createElement('dialog');
  dialog.className = 'boat-book sale';
  dialog.setAttribute('aria-label','确认出售');
  dialog.innerHTML = '<form method="dialog" class="window"><div class="title-bar">确认出售</div><div class="window-body"><p></p><div class="book-tools"><button value="cancel" autofocus>取消</button><button value="sell">确认出售</button></div></div></form>';
  dialog.querySelector('p')!.textContent = message;
  document.body.append(dialog);
  return new Promise(resolve => {
    dialog.onclose = () => {
      dialog.remove();
      resolve(dialog.returnValue === 'sell');
    };
    dialog.showModal();
  });
}
