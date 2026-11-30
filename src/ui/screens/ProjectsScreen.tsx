import { useEffect, useRef, useState } from 'preact/hooks';
import type { Project } from '../../state/project';
import { listProjects, parseProjectFile, saveProject, storageAvailable, type SavedProject } from '../../state/storage';
import { exportProject, readLastExport } from '../projectExport';
import { ConfirmSheet, Panel, Note } from '../design-system';
import { S } from '../strings';
import { fmt } from '../format';
import { loadRoomDraft } from '../roomDraft';
import type { Destination } from '../navigation';
import { removeSaved, switchProject, type Replace } from '../roomSetup';

interface Props {
  project: Project;
  /** done — сообщение о результате: экран к этому времени уже закрыт, его показывает приложение. */
  onReplace: (p: Project, done?: string) => void;
  onRename: (name: string) => void;
  onGo: (t: Destination) => void;
}

type Msg = { text: string; tone: 'good' | 'warn'; at: 'project' | 'file' };

const fmtDate = (iso: string) => new Date(iso).toLocaleString('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });

/**
 * Проекты — всё о файлах проекта, по группам (024): «Текущий проект» (название, «Сохранить», «Новый проект»),
 * «Импорт и экспорт» (перенос файлом, бывший одноимённый экран меню), «Сохранённые». Открывается из меню;
 * вернуться — нижней панелью или пунктом меню «Начать» (025; «← Назад» из 023 убрана).
 * 023: «Сохранить» и «Экспорт» — только у созданной комнаты;
 * «Новый проект», «Открыть» и «Импорт» спрашивают, если введённое в текущем проекте пропадёт.
 * 037: замена и удаление проекта — операции roomSetup (черновик комнаты и скан на устройстве).
 * 033: пока список сохранённых не прочитан, «Новый проект» и «Импорт» недоступны. Повреждённый сохранённый проект (029)
 * виден в списке, но не открывается. «Удалить» — после подтверждения.
 */
export function ProjectsScreen({ project, onReplace, onRename, onGo }: Props) {
  // null — список сохранённых ещё читается
  const [list, setList] = useState<SavedProject[] | null>(null);
  // список не прочитался: есть ли сохранённая копия текущего проекта, неизвестно
  const [unread, setUnread] = useState(false);
  const [canStore, setCanStore] = useState(true);
  const [msg, setMsg] = useState<Msg | null>(null);
  const [ask, setAsk] = useState<Replace | null>(null);
  const [removing, setRemoving] = useState<SavedProject | null>(null);
  const [lastExport, setLastExport] = useState(() => readLastExport(project.id));
  const fileInput = useRef<HTMLInputElement>(null);

  const ready = project.roomReady;
  const draft = ready ? null : loadRoomDraft(project.id, project.room);
  // комната задана частично: начата ручная настройка или распознан скан, но «Сохранить» ещё не нажато
  const partial = !ready && (!!draft || !!project.scanInfo);
  const savedCopy = list?.find((p) => p.id === project.id);
  // созданная комната, которой нет в списке, которая изменилась после сохранения или чья сохранённая копия повреждена
  const unsaved = ready && (!savedCopy || 'broken' in savedCopy || project.updatedAt > savedCopy.updatedAt);
  const toRoom = () => onGo(draft ? `room/${draft.reached}` : 'room/overview');
  const replaceNow = (r: Replace) => {
    setAsk(null);
    // скан текущего проекта удаляется, только когда известно, что сохранённой копии, которой он нужен, нет
    switchProject(project, r, list === null || unread || !!savedCopy, (next) => onReplace(next, r.kind === 'import' ? S.projects.imported : undefined));
  };
  // спросить, только если введённое пропадёт: комната задана частично или созданная комната не сохранена
  const replace = (r: Replace) => (partial || unsaved ? setAsk(r) : replaceNow(r));

  const refresh = () => listProjects().then((l) => { setList(l); setUnread(false); }, () => { setList([]); setUnread(true); });
  useEffect(() => {
    storageAvailable().then((ok) => { setCanStore(ok); if (ok) refresh(); else setList([]); });
  }, []);

  const save = async () => {
    const copy = { ...project, updatedAt: new Date().toISOString() };
    try {
      await saveProject(copy);
      // копия в списке сразу: до повторного чтения «Новый проект» и «Открыть» не спрашивают зря
      setList((l) => l && [copy, ...l.filter((p) => p.id !== copy.id)]);
      setMsg({ text: S.projects.saved, tone: 'good', at: 'project' });
      refresh();
    } catch {
      setMsg({ text: S.projects.storageOff, tone: 'warn', at: 'project' });
    }
  };

  // 024: экспорт — через «Поделиться» (на iPhone «Сохранить в Файлы» → iCloud Drive), на компьютере — скачивание
  const exportFile = async () => {
    const now = await exportProject(project);
    if (!now) return;
    setLastExport(now);
    setMsg({ text: S.projects.exported, tone: 'good', at: 'file' });
  };

  const importFile = async (f: File) => {
    try {
      const p = parseProjectFile(await f.text());
      // 024: в файле более старая версия этого же проекта — спросить всегда, как прежний «Импорт и экспорт»
      if (p.id === project.id && p.updatedAt < project.updatedAt) setAsk({ kind: 'import', p });
      else replace({ kind: 'import', p });
    } catch (e) {
      setMsg({ text: (e as Error).message, tone: 'warn', at: 'file' });
    }
  };

  const remove = async (id: string) => {
    setRemoving(null);
    await removeSaved(project, id);
    refresh();
  };

  const note = (at: Msg['at']) => msg?.at === at && <Note tone={msg.tone}>{msg.text}</Note>;

  return (
    <div class="screen">
      <Panel title={S.projects.current}>
        <div class="field">
          <label for="pname">{S.projects.name}</label>
          <div class="field__box">
            <input id="pname" value={project.name} onInput={(e) => onRename((e.target as HTMLInputElement).value)} />
          </div>
        </div>
        <p class="muted small">{S.projects.changed(fmtDate(project.updatedAt))}</p>
        <div class="btn-row">
          <button type="button" class="btn btn--primary" onClick={save} disabled={!canStore || !ready}>{S.projects.save}</button>
          <button type="button" class="btn btn--tonal" disabled={!list} onClick={() => replace({ kind: 'new' })}>{S.projects.newProject}</button>
        </div>
        {!ready && (
          <>
            <Note>{partial ? S.projects.needRoomPartial : S.projects.needRoom}</Note>
            <div class="btn-row">
              <button type="button" class="btn btn--ghost" onClick={toRoom}>{partial ? S.projects.continueRoom : S.projects.createRoom} →</button>
            </div>
          </>
        )}
        {note('project')}
        {!canStore && <Note tone="warn">{S.projects.storageOff}</Note>}
      </Panel>

      <Panel title={S.projects.file}>
        <div class="btn-row">
          <button type="button" class="btn" disabled={!list} onClick={() => fileInput.current?.click()}><ImportIcon /> {S.projects.importFile}</button>
          <button type="button" class="btn" disabled={!ready} onClick={() => void exportFile()}><ExportIcon /> {S.projects.exportFile}</button>
        </div>
        {lastExport && <p class="muted small">{S.projects.lastExport(fmtDate(lastExport))}</p>}
        {note('file')}
        <p class="small">{S.projects.fileIntro}</p>
        <ol class="small steps-list">{S.projects.fileSteps.map((t, ki) => <li key={ki}>{t}</li>)}</ol>
        <p class="muted small">{S.projects.fileNote}</p>
        <input
          ref={fileInput}
          type="file"
          accept=".json,application/json"
          class="visually-hidden"
          onChange={(e) => {
            const f = (e.target as HTMLInputElement).files?.[0];
            if (f) importFile(f);
            (e.target as HTMLInputElement).value = '';
          }}
        />
      </Panel>

      <Panel title={S.projects.list}>
        {list && (list.length === 0 ? (
          <p class="muted small">{unread ? S.projects.unread : S.projects.none}</p>
        ) : (
          <ul class="project-list">
            {list.map((p) => (
              <li key={p.id}>
                <div>
                  <strong>{p.name}</strong>
                  <span class="muted small">
                    {'broken' in p ? S.projects.broken(p.broken) : (
                      <>{p.roomReady ? `${fmt(p.room.depth, 2)} × ${fmt(p.room.width, 2)} × ${fmt(p.room.height, 2)} м` : S.projects.noRoom}, {new Date(p.updatedAt).toLocaleDateString('ru-RU')}</>
                    )}
                  </span>
                </div>
                <div class="btn-row btn-row--tight">
                  {!('broken' in p) && <button type="button" class="btn btn--small" onClick={() => replace({ kind: 'open', p })}>{S.projects.open}</button>}
                  <button
                    type="button"
                    class="btn btn--small btn--ghost"
                    onClick={() => setRemoving(p)}
                    aria-label={`${S.projects.remove} ${p.name}`}
                  >
                    {S.projects.remove}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        ))}
      </Panel>
      {ask && <ReplaceSheet ask={ask} project={project} partial={partial} unsaved={unsaved} onCancel={() => setAsk(null)} onConfirm={() => replaceNow(ask)} />}
      {removing && <ConfirmSheet title={S.projects.removeTitle(removing.name)}
        text={removing.id === project.id ? S.projects.removeOpenText : 'broken' in removing ? S.projects.removeBrokenText : S.projects.removeText}
        confirm={S.projects.remove} cancel={S.projects.cancel} onCancel={() => setRemoving(null)} onConfirm={() => void remove(removing.id)} />}
    </div>
  );
}

/** Предупреждение перед заменой текущего проекта (023; 024 — версия того же проекта из файла). */
function ReplaceSheet({ ask, project, partial, unsaved, onCancel, onConfirm }: {
  ask: Replace; project: Project; partial: boolean; unsaved: boolean; onCancel: () => void; onConfirm: () => void;
}) {
  const T = S.projects;
  const loss = partial ? T.leavePartial : unsaved ? T.leaveUnsaved : '';
  if (ask.kind === 'new') return <ConfirmSheet title={T.newTitle} text={loss} confirm={T.newConfirm} cancel={T.cancel} onCancel={onCancel} onConfirm={onConfirm} />;
  const same = ask.p.id === project.id;
  let title: string, text: string, confirm = T.openConfirm;
  if (ask.kind === 'open' && same && !partial) {
    // тот же проект из списка: откроется сохранённая версия, пропадут изменения после сохранения
    title = T.revertTitle; text = T.revertText; confirm = T.revertConfirm;
  } else if (ask.kind === 'import' && same) {
    const f = fmtDate(ask.p.updatedAt), c = fmtDate(project.updatedAt);
    title = T.sameTitle;
    text = [ask.p.updatedAt < project.updatedAt ? T.sameOlder(f, c) : T.sameOther(f, c), loss].filter(Boolean).join(' ');
  } else {
    title = ask.kind === 'open' ? T.openTitle(ask.p.name) : T.importTitle(ask.p.name);
    text = loss;
  }
  return <ConfirmSheet title={title} text={text} confirm={confirm} cancel={T.cancel} onCancel={onCancel} onConfirm={onConfirm} />;
}

// Значки файла проекта (023)
const ImportIcon = () => (
  <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12 M7 10l5 5 5-5 M5 21h14" /></svg>
);
const ExportIcon = () => (
  <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V3 M7 8l5-5 5 5 M5 21h14" /></svg>
);
