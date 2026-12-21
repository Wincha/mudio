import { INFO_FIELDS, infoLimit, type ProjectInfo } from '../core/project-state.ts';
import { t, tag } from '../i18n/index.ts';
import { findWindow, openWindow } from './window.ts';

export interface InfoHost {
  get(): ProjectInfo;
  /** Cada cambio es un paso del historial. */
  set(info: ProjectInfo): void;
}

/** Para elegir sin escribir; se puede poner cualquier otro. Son nombres de estilos, iguales en todos los idiomas. */
const GENRES = ['Acid techno', 'Ambient', 'Breakbeat', 'Drum & bass', 'Dubstep', 'Electro', 'Hardcore', 'Hardstyle', 'House',
  'Jumpstyle', 'Lo-fi', 'Makina', 'Pop', 'Techno', 'Trance', 'Uptempo'];

/** Solo se abre lo que es una página web. */
const isLink = (url: string) => /^https?:\/\/\S+$/i.test(url.trim());

/** Ventana con la información del proyecto: título, autor, género, comentarios y enlace. Todo opcional. */
export function createInfoEditor(host: InfoHost) {
  let refresh = () => {};

  function open(): void {
    const opened = findWindow('info');
    if (opened) return opened.raise();
    openWindow({
      id: 'info', title: () => t('info'),
      tabs: [{ id: 'info', label: () => t('info'), icon: '', createGui, destroyGui() { refresh = () => {}; } }],
    });
  }

  function createGui(): HTMLElement {
    const form = document.createElement('div');
    form.className = 'info';
    const genres = document.createElement('datalist');
    genres.id = 'info-genres';
    genres.append(...GENRES.map((genre) => Object.assign(document.createElement('option'), { value: genre })));
    const visit = tag(document.createElement('a'), 'text', 'info.visit');
    visit.target = '_blank';
    visit.rel = 'noopener noreferrer';

    const fields = INFO_FIELDS.map((field) => {
      const input = field === 'comments' ? document.createElement('textarea') : document.createElement('input');
      if (input instanceof HTMLInputElement) {
        input.type = field === 'url' ? 'url' : 'text';
        if (field === 'genre') input.setAttribute('list', genres.id);
      } else input.rows = 5;
      input.id = `info-${field}`;
      input.maxLength = infoLimit(field);
      input.spellcheck = field === 'comments';
      input.oninput = () => {
        host.set({ ...host.get(), [field]: input.value });
        if (field === 'url') show();
      };
      const label = tag(document.createElement('label'), 'text', `info.${field}`);
      label.htmlFor = input.id;
      const row = document.createElement('div');
      row.className = 'info-row';
      row.append(label, input);
      if (field === 'url') row.append(visit);
      form.append(row);
      return { field, input };
    });
    form.append(genres);

    function show(): void {
      const url = host.get().url ?? '';
      visit.hidden = !isLink(url);
      if (!visit.hidden) visit.href = url.trim();
    }
    refresh = () => {
      const info = host.get();
      // Lo que se está escribiendo no se pisa.
      for (const { field, input } of fields) if (document.activeElement !== input) input.value = info[field] ?? '';
      show();
    };
    refresh();
    return form;
  }

  return {
    open,
    /** La información ha cambiado desde fuera: otro proyecto, deshacer… */
    refresh: () => refresh(),
  };
}
