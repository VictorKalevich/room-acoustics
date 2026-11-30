// Подпись главной оценки: цель по каналам без пары считается как «Меньше провалов» и так же подписана.
import { describe, expect, it } from 'vitest';
import { ScoreBlock } from '../../src/ui/components/ScoreBlock';
import { channelPair, countedObjective } from '../../src/ui/components/ObjectivePicker';
import { defaultSources } from '../../src/state/project';
import { S } from '../../src/ui/strings';

/** Тексты разметки без отрисовки: у ScoreBlock нет хуков. */
function texts(n: unknown): string[] {
  if (n == null || typeof n === 'boolean') return [];
  if (typeof n === 'string' || typeof n === 'number') return [String(n)];
  if (Array.isArray(n)) return n.flatMap(texts);
  return texts((n as { props?: { children?: unknown } }).props?.children);
}

describe('подпись оценки по цели', () => {
  const shown = (pair?: boolean) => texts(ScoreBlock({ objective: { id: 'complement' }, pair, objScore: 0.5, flatScore: 3 }));

  it('цель по каналам с парой — подпись и словесная оценка каналов', () => {
    expect(shown(true)).toContain(S.objective.short.complement);
    expect(shown(true)).toContain(S.scoreBlock.gradeChannels.good);
    expect(shown()).toContain(S.objective.short.complement);
  });

  it('без пары — подпись, пояснение и словесная оценка «Меньше провалов»', () => {
    const t = shown(false);
    expect(t).toContain(S.objective.short.dips);
    expect(t).toContain(S.scoreBlock.explain.dips('0,5'));
    expect(t).toContain(S.scoreBlock.gradeDips.good);
    expect(t).not.toContain(S.objective.short.complement);
  });

  it('каналы есть что сравнивать: пара колонок или чётное число сабвуферов', () => {
    expect(channelPair(defaultSources(2, 0))).toBe(true);
    expect(channelPair(defaultSources(1, 2))).toBe(true);
    expect(channelPair(defaultSources(0, 4))).toBe(true);
    expect(channelPair(defaultSources(1, 1))).toBe(false);
    expect(channelPair(defaultSources(1, 3))).toBe(false);
  });

  it('результат подбора записывает цель, по которой считали: без пары цель по каналам — «Меньше провалов»', () => {
    expect(countedObjective({ id: 'complement' }, defaultSources(1, 1))).toEqual({ id: 'dips' });
    expect(countedObjective({ id: 'match' }, defaultSources(1, 3))).toEqual({ id: 'dips' });
    expect(countedObjective({ id: 'match' }, defaultSources(2, 1))).toEqual({ id: 'match' });
    expect(countedObjective({ id: 'wideLow' }, defaultSources(1, 1))).toEqual({ id: 'wideLow' });
    expect(countedObjective(undefined, defaultSources(2, 1))).toEqual({ id: 'flat' });
  });
});
