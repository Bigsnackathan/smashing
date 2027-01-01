export type PowerType = 'green' | 'red' | 'blue' | 'purple' | 'steel' | 'amber' | 'pink' | 'bone' | 'ice';
export type ResponseRate = 'peaceful' | 'relaxed' | 'normal' | 'intense';
export type Difficulty = 'easy' | 'normal' | 'hard';
export interface SettingsData { power: PowerType; response: ResponseRate; difficulty: Difficulty; turn: 'snap' | 'smooth'; comfort: 'off' | 'light' | 'strong'; hair: number; tone: number; shirt: number; pants: number; tips: 'on' | 'off'; music: 'on' | 'off'; sky: 'auto' | 'day' | 'golden' | 'sunset' | 'night' | 'storm' }
type Key = keyof SettingsData;

/** Saved choices from earlier versions. The old comfort switch had one strength, which the light one replaces. */
export function revive(saved: Record<string, unknown>): Partial<SettingsData> {
  const v = { ...saved }; if (v.comfort === 'on') v.comfort = 'light'; else if ('comfort' in v && !['off', 'light', 'strong'].includes(v.comfort as string)) delete v.comfort; return v as Partial<SettingsData>;
}

/** The player's choices, kept between visits. */
export class Settings {
  readonly v: SettingsData = { power: 'green', response: 'relaxed', difficulty: 'normal', turn: 'snap', comfort: 'light', hair: 0, tone: 1, shirt: 0, pants: 0, tips: 'on', music: 'on', sky: 'auto' };
  private subs: ((k: Key) => void)[] = [];
  constructor() { try { Object.assign(this.v, revive(JSON.parse(localStorage.getItem('smashing-settings') ?? '{}'))); } catch { /* storage can be blocked */ } }
  on(f: (k: Key) => void) { this.subs.push(f); }
  set<K extends Key>(k: K, v: SettingsData[K]) { if (this.v[k] === v) return; this.v[k] = v; try { localStorage.setItem('smashing-settings', JSON.stringify(this.v)); } catch { /* storage can be blocked */ } for (const f of this.subs) f(k); }
  /** Damage taken, numbers and patience of whoever comes after you. */
  get hurt() { return { easy: 0.45, normal: 1, hard: 1.7 }[this.v.difficulty]; }
  get numbers() { return { easy: 0.7, normal: 1, hard: 1.35 }[this.v.difficulty]; }
}

export interface Choice { key: Key; title: string; options: { value: string | number; label: string; note?: string }[] }
/** What the pause menu offers, in VR and on the page. */
export const CHOICES: Choice[] = [
  { key: 'response', title: 'Police and army', options: [{ value: 'peaceful', label: 'Peaceful', note: 'Nobody ever comes after you' }, { value: 'relaxed', label: 'Relaxed', note: 'Long quiet stretches, slow build-up' }, { value: 'normal', label: 'Normal', note: 'They answer real damage' }, { value: 'intense', label: 'Intense', note: 'Little rest between fights' }] },
  { key: 'difficulty', title: 'Enemy strength', options: [{ value: 'easy', label: 'Easy' }, { value: 'normal', label: 'Normal' }, { value: 'hard', label: 'Hard' }] },
  { key: 'sky', title: 'Time and weather', options: [{ value: 'auto', label: 'Moving' }, { value: 'day', label: 'Day' }, { value: 'golden', label: 'Late sun' }, { value: 'sunset', label: 'Sunset' }, { value: 'night', label: 'Night' }, { value: 'storm', label: 'Storm' }] },
  { key: 'turn', title: 'Turning in VR', options: [{ value: 'snap', label: 'Snap' }, { value: 'smooth', label: 'Smooth' }] },
  { key: 'comfort', title: 'Soft edges in motion', options: [{ value: 'off', label: 'Off' }, { value: 'light', label: 'Light' }, { value: 'strong', label: 'Strong' }] },
  { key: 'tips', title: 'Teach me the moves', options: [{ value: 'on', label: 'On' }, { value: 'off', label: 'Off' }] },
  { key: 'music', title: 'Music', options: [{ value: 'on', label: 'On' }, { value: 'off', label: 'Off' }] },
];
