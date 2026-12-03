import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import type { Room } from '../core/types';
import { useProject } from './useProject';
import { computeReverb } from '../core/reverb';
import { computeModes } from '../core/modes';
import { roomSnapshot } from '../core/noiseModes';
import { RoomScreen } from './screens/RoomScreen';
import { RoomEditor } from './screens/room/RoomEditor';
import { ModesScreen } from './screens/ModesScreen';
import { PlacementScreen } from './screens/PlacementScreen';
import { ProjectsScreen } from './screens/ProjectsScreen';
import { TuningScreen } from './screens/TuningScreen';
import { FieldScreen } from './screens/FieldScreen';
import { Drawer } from './components/Drawer';
import { SectionNav, Toast } from './design-system';
import { RetainedSection } from './components/RetainedSection';
import { SectionVisibility } from './components/SectionVisibility';
import { ScreenBoundary } from './components/ErrorBoundary';
import { DraftFailure } from './components/DraftFailure';
import { routePath, useNavigation, type Tab, type AnalysisView } from './navigation';
import { TermSheet, showTerm } from './components/Term';
import { MiniPlayer } from './components/MiniPlayer';
import { WizardStrip } from './components/WizardStrip';
import { wizardOn } from './wizard';
import { HelpScreen } from './screens/HelpScreen';
import { NoiseScreen } from './screens/NoiseScreen';
import { MeasureScreen } from './screens/MeasureScreen';
import { ReportScreen } from './screens/ReportScreen';
import { VoiceScreen } from './screens/VoiceScreen';
import { OverviewScreen } from './screens/OverviewScreen';
import { PlacementFirst, RoomFirst } from './screens/Gates';
import { AboutScreen } from './screens/AboutScreen';
import { setFieldFocus } from './screens/FieldScreen';
import { S } from './strings';
import { fmt } from './format';
import { consumeJustUpdated } from './updates';
import { activeTreatments } from '../core/treatments';
import { loadRoomDraft } from './roomDraft';

/**
 * Экраны с расчётами: пока комната не создана, на них — «Сначала создайте комнату» (021). С 022 до создания
 * комнаты этих разделов нет ни в нижней панели, ни в меню; заглушка остаётся для старых ссылок.
 */
const NEEDS_ROOM: Tab[] = ['modes', 'placement', 'tuning', 'measure', 'voice', 'report'];

/** Вкладки нижней панели по порядку зависимостей (022); «Проекты» — в меню (024, раньше — кнопка в верхней панели). */
const BAR: ('room' | 'placement' | 'modes' | 'tuning' | 'voice')[] = ['room', 'placement', 'modes', 'tuning', 'voice'];
const TITLES: Record<Tab, string> = {
  room: S.room.title,
  modes: S.tabs.modes,
  placement: S.placement.title,
  tuning: S.tuning.title,
  projects: S.projects.title,
  noise: S.drawer.items.noise,
  measure: S.drawer.items.measure,
  voice: S.drawer.items.voice,
  report: S.drawer.items.report,
  help: S.drawer.items.help,
  about: S.drawer.items.about,
};

export function App() {
  const { route, go } = useNavigation();
  const { tab, placement: placementMode, analysis: modesView } = route;
  const [drawer, setDrawer] = useState(false);
  const menu = useRef<HTMLButtonElement>(null);
  const [wizard, setWizard] = useState(wizardOn());
  const [, setWizardTick] = useState(0);
  const {
    project, ready, problem, retry, startNew,
    onRoom, onSources, onConstraints, onSetup, onSetups, onVoice, onPrecision, onResult, onRename, onSelect, onReplace,
  } = useProject();
  const [justUpdated, setJustUpdated] = useState(consumeJustUpdated);
  // сообщение после замены проекта (импорт): «Проекты» к этому времени уже закрыты
  const [notice, setNotice] = useState<{ text: string; n: number } | null>(null);
  // переход, в том числе «назад» браузера, закрывает меню и пояснение термина: они относятся к прежнему разделу
  const path = routePath(route);
  useLayoutEffect(() => { setDrawer(false); showTerm(null); }, [path]);

  const setModes = (v: AnalysisView) => go(v === 'list' ? 'analysis/list' : v === 'overview' ? 'analysis' : 'field');
  const refreshWizard = () => { setWizard(wizardOn()); setWizardTick((x) => x + 1); };
  const setMode = (m: 'auto' | 'manual') => {
    go(m === 'manual' ? 'manual' : 'placement/auto');
  };

  const reverb = useMemo(() => computeReverb(project.room), [project.room]);
  const fMax = Math.min(500, Math.max(200, reverb.schroeder));
  const modes = useMemo(() => computeModes(project.room, fMax), [project.room, fMax]);
  // 057: шумомер получает тот же список мод, что и экран «Моды», только как сведения о комнате измерения.
  const noiseRoom = useMemo(() => roomSnapshot(project.room, modes, fMax, reverb.schroeder), [project.room, modes, fMax, reverb.schroeder]);

  const r = project.room;
  const roomReady = project.roomReady;
  // 022: места колонок, сабвуфера и слушателя выбраны (подбор, вручную или «Колонки стоят так»)
  const placed = !!project.current.placed;
  const toPlacement = (m: 'auto' | 'manual') => go(m === 'manual' ? 'manual' : 'placement/auto');
  const title = tab === 'room' && route.room !== 'overview' ? S.editor.title : TITLES[tab];
  // 025: «Начать» в меню, пока комната не создана; подсказка — откуда продолжится настройка
  const draft = roomReady ? null : loadRoomDraft(project.id, project.room);
  const start = roomReady ? null : {
    hint: project.scanInfo ? S.drawer.startScan : draft ? S.drawer.startDraft(S.editor.stepLabels[draft.reached]) : S.drawer.startHint,
    onPick: () => { setDrawer(false); go('room/overview'); },
  };
  // 028: каждый раздел — в своей границе ошибок; сбой одного не трогает остальные, шапку, меню и нижнюю панель
  const guard = (name: string, node: ComponentChildren) => (
    <ScreenBoundary name={name} project={project} onReport={name === TITLES.about ? undefined : () => go('about')}>{node}</ScreenBoundary>
  );
  // 029: рабочий проект не открылся — только сообщение; разделы не монтируются и не работают с пустым проектом
  if (problem) return <DraftFailure problem={problem} onRetry={retry} onNew={() => { startNew(); go('room/overview'); }} />;
  if (!ready) return <div class="screen"><p role="status">Открываем проект…</p></div>;
  return (
    <div class={`app${roomReady ? '' : ' app--start'}`}>
      <header class="topbar">
        <div class="topbar__inner">
          <button type="button" ref={menu} class="topbar__menu" aria-label={S.drawer.open} aria-expanded={drawer} onClick={() => setDrawer(true)}>
            <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16 M4 12h16 M4 17h16" /></svg>
          </button>
          <div class="topbar__text">
            <h1 class={`topbar__title${title.length > 14 ? ' is-long' : ''}`}>{title}</h1>
            <span class="topbar__room">
              {project.name}{roomReady ? `, ${fmt(r.depth, 2)} × ${fmt(r.width, 2)} × ${fmt(r.height, 2)} м` : ''}
            </span>
          </div>
        </div>
      </header>

      {justUpdated && (
        <div class="update-banner" role="status">
          <span>{S.projects.updated}</span>
          <button type="button" class="update-banner__close" aria-label="Закрыть" onClick={() => setJustUpdated(false)}>×</button>
        </div>
      )}

      <Drawer open={drawer} current={tab} roomReady={roomReady} start={start} menu={menu} onClose={() => setDrawer(false)} onPick={(i) => { setDrawer(false); go(i); }} />
      <TermSheet />
      {notice && <Toast message={notice.text} trigger={notice.n} />}

      <main class="content" key={project.id}>
        {wizard && <WizardStrip project={project} onGo={(t) => go(t)} onChange={refreshWizard} />}
        {activeTreatments(r).length > 0 && (
          <div class="whatif-strip" role="status">
            <span>{S.treat.whatIf}</span>
            <span class="whatif-strip__btns">
              {(tab !== 'tuning' || route.tuning !== 'treatment') && <button type="button" class="btn btn--small btn--ghost" onClick={() => go('tuning/treatment')}>{S.treat.whatIfOpen}</button>}
              <button type="button" class="btn btn--small" onClick={() => onRoom({ ...r, treatmentsOn: false })}>{S.treat.whatIfOff}</button>
            </span>
          </div>
        )}
        <div hidden={tab !== 'room' || route.room !== 'overview'}>
          <SectionVisibility visible={tab === 'room' && route.room === 'overview'}>
            {guard(TITLES.room, <RoomScreen project={project} reverb={reverb} onRoom={onRoom} onGo={(t) => go(t)} />)}
          </SectionVisibility>
        </div>
        {tab === 'room' && route.room !== 'overview' && guard(S.editor.title,
          <RoomEditor project={project} step={route.room} onStep={(s, replace) => go(`room/${s}`, replace)} onRoom={onRoom} onBack={() => go('room/overview')} />,
        )}
        {!roomReady && NEEDS_ROOM.includes(tab) && <RoomFirst onGo={() => go('room/overview')} />}
        {roomReady && tab === 'modes' && guard(TITLES.modes,
          <>
            <div class="screen modes-switch">
              <SectionNav label="Раздел анализа" value={modesView} options={[{ value: 'overview', label: S.modesView.overview }, { value: 'list', label: S.modesView.list }, { value: 'field', label: S.modesView.field }]} onChange={setModes} />
            </div>
            {modesView === 'list' && <ModesScreen room={r} modes={modes} fMax={fMax} reverb={reverb} />}
            {modesView === 'field' && (placed ? <FieldScreen project={project} modes={modes} onSetup={onSetup} /> : <PlacementFirst onGo={toPlacement} />)}
            {modesView === 'overview' && (placed ? (
              <OverviewScreen project={project} modes={modes} reverb={reverb} onGo={(t, f) => { if (t === 'field') { if (f) setFieldFocus(f); setModes('field'); } else go(t); }} />
            ) : <PlacementFirst onGo={toPlacement} />)}
          </>,
        )}
        {roomReady && <div hidden={tab !== 'placement'}><SectionVisibility visible={tab === 'placement'}>
          {guard(TITLES.placement, <PlacementScreen
            project={project}
            onSources={onSources}
            onConstraints={onConstraints}
            onPrecision={onPrecision}
            onResult={onResult}
            onSelect={onSelect}
            mode={placementMode}
            onMode={setMode}
            onSetup={onSetup}
            onSetups={onSetups}
            onGo={(t) => go(t)}
          />)}
        </SectionVisibility></div>}
        {roomReady && placed && <RetainedSection active={tab === 'tuning'}>
          {guard(TITLES.tuning, <TuningScreen project={project} modes={modes} onSetup={onSetup} onRoom={(room) => onRoom(room)} view={route.tuning} active={tab === 'tuning'} onGo={go} />)}
        </RetainedSection>}
        {roomReady && !placed && tab === 'tuning' && <PlacementFirst onGo={toPlacement} />}
        {tab === 'projects' && guard(TITLES.projects,
          <ProjectsScreen
            project={project}
            onReplace={(p, done) => { onReplace(p); go('room/overview'); setNotice((x) => (done ? { text: done, n: (x?.n ?? 0) + 1 } : null)); }}
            onRename={onRename}
            onGo={go}
          />,
        )}
        {tab === 'noise' && guard(TITLES.noise, <NoiseScreen project={roomReady ? { id: project.id, name: project.name, room: noiseRoom } : null} />)}
        {roomReady && <RetainedSection active={tab === 'measure'}>
          {guard(TITLES.measure, <MeasureScreen project={project} onSetup={onSetup} onRoom={(room: Room) => onRoom(room)} onGo={go} view={route.measure} active={tab === 'measure'} onPlacement={toPlacement} />)}
        </RetainedSection>}
        {roomReady && tab === 'voice' && guard(TITLES.voice, <VoiceScreen project={project} onVoice={onVoice} onPrecision={onPrecision} />)}
        {roomReady && tab === 'report' && guard(TITLES.report, <ReportScreen project={project} modes={modes} reverb={reverb} onPlacement={toPlacement} />)}
        {tab === 'help' && guard(TITLES.help, <HelpScreen project={project} onGo={(t) => go(t)} onWizard={refreshWizard} />)}
        {tab === 'about' && guard(TITLES.about, <AboutScreen project={project} />)}
      </main>

      <MiniPlayer />

      {roomReady && <nav class="tabbar" aria-label="Разделы">
        {BAR.map((t, ki) => (
          <button key={ki} type="button" class={t === tab ? 'is-on' : ''} aria-current={t === tab ? 'page' : undefined} onClick={() => go(t)}>
            <span class="tabbar__mark"><TabIcon tab={t} /></span>
            <span>{S.tabs[t]}</span>
          </button>
        ))}
      </nav>}
    </div>
  );
}

function TabIcon({ tab }: { tab: Tab }) {
  const paths: Partial<Record<Tab, string>> = {
    room: 'M4 5h16v14H4z M4 5l3 3h10l3-3 M7 8v8 M17 8v8',
    modes: 'M3 19h18 M6 19V7 M10 19v-7 M14 19V5 M18 19v-9',
    placement: 'M5 4h4v5H5z M15 4h4v5h-4z M12 19.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z M7 9l5 6 5-6',
    tuning: 'M5 4v16 M12 4v16 M19 4v16 M3 15h4 M10 8h4 M17 13h4',
    voice: 'M10 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z M3.5 21v-1.5a6.5 6.5 0 0 1 13 0V21 M18.2 5.5a1.5 1.5 0 0 1 3 0v3a1.5 1.5 0 0 1-3 0z M19.7 10v3.5',
  };
  return (
    <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d={paths[tab] ?? ''} />
    </svg>
  );
}
